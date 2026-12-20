"""Run real CEPs you may hold through the Soroban engine and the adapter parser, offline. Prints counts only.

Usage: py -3 -I -B experiments/pacto-v2/cep_private_check.py <folder of CEP XML files> <issuer public key PEM> <bank code>

The expected fields are derived here, independently of the Rust parser, from the signed original string:
`cadenaCDA` without its trailing seal. The files, fields and key stay on this machine.
"""

import base64
import calendar
from datetime import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("cep_local", ROOT / "tools/cep_local.py")
cep_local = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cep_local)


def record(path, bank_code):
    root = cep_local.document(path)
    cadena, seal = root.get("cadenaCDA") or "", root.get("sello") or ""
    if not seal or not cadena.endswith(seal):
        return None
    signed = cadena[: -len(seal)]
    parts = signed.split("|")
    amount = parts[19] if len(parts) == 47 else ""
    if not signed.endswith("||") or not re.fullmatch(r"[0-9]+\.[0-9]{1,2}", amount):
        return None
    whole, cents = amount.split(".")
    local = datetime.strptime(parts[4] + parts[5], "%d%m%Y%H%M%S")
    payee = parts[15]
    return {
        "message": signed.encode("utf-8").hex(), "signature": base64.b64decode(seal).hex(),
        "sha256": hashlib.sha256(signed.encode("utf-8")).hexdigest(),
        "payer": parts[10].encode("utf-8").hex(), "payee": payee.encode("utf-8").hex(),
        "concept": parts[17].encode("utf-8").hex(), "minor": str(int(whole) * 100 + int(cents.ljust(2, "0"))),
        # The parser reads the receipt time as Mexico City local time, UTC-06:00.
        "payment_time": str(calendar.timegm(local.timetuple()) + 6 * 3600),
        # The engine's own rule: account type 40 (CLABE) in field 14, then an 18-digit CLABE of that bank.
        "scope": "in" if parts[14] == "40" and re.fullmatch(r"[0-9]{18}", payee) and payee[:3] == bank_code else "out",
    }


def main(folder, key, bank_code):
    if not os.environ.get("TW_WASM") or not re.fullmatch(r"[0-9]{3}", bank_code) or bank_code == "000":
        raise SystemExit("Set TW_WASM to the pinned local WASM and pass a bank code from 001 to 999.")
    modulus = subprocess.run(["openssl", "rsa", "-pubin", "-in", key, "-noout", "-modulus"], capture_output=True, text=True)
    if modulus.returncode != 0 or not modulus.stdout.startswith("Modulus="):
        raise SystemExit("The public key could not be read as an RSA key.")
    n = int(modulus.stdout.strip().split("=", 1)[1], 16)
    records, unsupported = [], 0
    for path in sorted(Path(folder).glob("*.xml")):
        try:
            entry = record(path, bank_code)
        except (cep_local.Rejected, ValueError, OSError):
            entry = None
        if entry is None:
            unsupported += 1
        elif entry["message"] not in {r["message"] for r in records}:
            records.append(entry)
    if not records:
        raise SystemExit(f"No supported CEP found ({unsupported} unsupported).")
    with tempfile.TemporaryDirectory(prefix="pow-cep-private-") as tmp:
        fixture = Path(tmp, "real.json")
        fixture.write_text(json.dumps({
            "n": n.to_bytes(256, "big").hex(), "r2": ((1 << 4096) % n).to_bytes(256, "big").hex(),
            "bank_code": bank_code, "count": str(len(records)), "records": records}), encoding="utf-8")
        result = subprocess.run(["cargo", "test", "--locked", "--release", "-p", "pow_trustless_work", "private_real_cep_bytes",
                                 "--", "--ignored", "--exact", "test::private_real_cep_bytes"],
                                cwd=ROOT, capture_output=True, text=True, env={**os.environ, "POW_CEP_PRIVATE": str(fixture)})
    # libtest exits 0 when a filter matches nothing, so require exactly the one test to have run and passed.
    ran = re.search(r"^test result: ok\. 1 passed; 0 failed;", result.stdout, re.MULTILINE) is not None
    in_scope = sum(r["scope"] == "in" for r in records)
    one_decimal = sum(len(bytes.fromhex(r["message"]).decode().split("|")[19].split(".")[1]) == 1 for r in records)
    print(json.dumps({"documents": len(records), "unsupported": unsupported, "in_bank_scope": in_scope,
                      "one_decimal_amounts": one_decimal, "engine_and_parser": "pass" if result.returncode == 0 and ran else "fail"}))
    # A failing assertion names the check only; print those names and the summary, nothing else.
    checks = {"parser accepts the real layout", "payer field", "payee field", "concept field", "amount", "payment time",
              "RS512 signature", "document hash", "bank scope", "changed byte rejected", "record count"}
    for line in (result.stdout + result.stderr).splitlines():
        if line.startswith("test result") or line.strip() in checks:
            print(line.strip())
    return 0 if result.returncode == 0 and ran else 1


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    raise SystemExit(main(*sys.argv[1:]))
