"""Run real CEPs you may hold through the Soroban engine and the adapter parser, offline. Prints counts only.

Run with --profile to verify the pin, certificate interval and XML display fields before Soroban.
The key argument then names the independently obtained leaf certificate instead of a public key.

The expected fields are derived here, independently of the Rust parser, from the signed original string:
`cadenaCDA` without its trailing seal. The files, fields and key stay on this machine.
"""

import base64
import calendar
from datetime import datetime, timezone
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


def record(root, bank_code):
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
        "message": signed.encode("utf-8").hex(), "signature": base64.b64decode(seal, validate=True).hex(),
        "sha256": hashlib.sha256(signed.encode("utf-8")).hexdigest(),
        "payer": parts[10].encode("utf-8").hex(), "payee": payee.encode("utf-8").hex(),
        "concept": parts[17].encode("utf-8").hex(), "minor": str(int(whole) * 100 + int(cents.ljust(2, "0"))),
        # The parser reads the receipt time as Mexico City local time, UTC-06:00.
        "payment_time": str(calendar.timegm(local.timetuple()) + 6 * 3600),
        # The engine's own rule: account type 40 (CLABE) in field 14, then an 18-digit CLABE of that bank.
        "scope": "in" if parts[14] == "40" and re.fullmatch(r"[0-9]{18}", payee) and payee[:3] == bank_code else "out",
    }


def certified_profile(filename, bank_code):
    profile = cep_local.load_profile(filename)
    expected = {"signed_attribute": "cadenaCDA", "seal_attribute": "sello", "signed_text": "attribute-before-seal",
                "beneficiary_bank_code": bank_code, "algorithm": "rsa-pkcs1-sha512", "field_count": 43, "serial_index": 42}
    # The XML FechaOperacion mirrors the operation date. The Soroban parser uses the separate
    # signed calendar date of the payment for its deadline comparison.
    indexes = {"payer_account": 8, "payee_account": 13, "concept": 15, "amount": 17, "payment_date": 1, "payment_time": 3}
    if (any(profile[field] != value for field, value in expected.items()) or profile["key"]["source"] != "certificate" or
            any(profile["display"][field]["index"] != index for field, index in indexes.items())):
        raise cep_local.Rejected("SOROBAN_PROFILE_MISMATCH")
    return profile


def main(folder, key, bank_code, profile_path=None, at=None):
    if not os.environ.get("TW_WASM") or not re.fullmatch(r"[0-9]{3}", bank_code) or bank_code == "000":
        raise SystemExit("Set TW_WASM to the pinned local WASM and pass a bank code from 001 to 999.")
    profile = certified_profile(profile_path, bank_code) if profile_path else None
    if profile is None:
        modulus = cep_local.openssl(["rsa", "-pubin", "-in", key, "-noout", "-modulus"])
    else:
        _, public_key = cep_local.certificate(key, profile, at)
        modulus = cep_local.openssl(["rsa", "-pubin", "-noout", "-modulus"], public_key)
    if modulus.returncode != 0 or not modulus.stdout.startswith(b"Modulus="):
        raise SystemExit("The public key could not be read as an RSA key.")
    n = int(modulus.stdout.strip().split(b"=", 1)[1], 16)
    records, unsupported = [], 0
    for path in sorted(Path(folder).glob("*.xml")):
        try:
            root = cep_local.document(path)
            if profile:
                cep_local.verify(root, key, "certificate", profile, at)
            entry = record(root, bank_code)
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
                      "one_decimal_amounts": one_decimal, "certificate_and_display_checked": profile is not None,
                      "official_cep_validated": False, "engine_and_parser": "pass" if result.returncode == 0 and ran else "fail"}))
    # A failing assertion names the check only; print those names and the summary, nothing else.
    checks = {"parser accepts the real layout", "payer field", "payee field", "concept field", "amount", "payment time",
              "RS512 signature", "document hash", "bank scope", "changed byte rejected", "record count"}
    for line in (result.stdout + result.stderr).splitlines():
        if line.startswith("test result") or line.strip() in checks:
            print(line.strip())
    return 0 if result.returncode == 0 and ran and (profile is None or unsupported == 0) else 1


if __name__ == "__main__":
    parser = cep_local.PrivateParser(description=__doc__)
    parser.add_argument("folder")
    parser.add_argument("key", help="Public key PEM, or an independently pinned leaf certificate with --profile")
    parser.add_argument("bank_code")
    parser.add_argument("--profile", help="Local certificate-backed CEP profile")
    parser.add_argument("--at", help="Independently justified certificate check time in UTC, YYYY-MM-DDTHH:MM:SSZ")
    args = parser.parse_args()
    try:
        if args.at and not args.profile:
            raise cep_local.Rejected("CERTIFICATE_TIME_UNUSED")
        at = datetime.strptime(args.at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc) if args.at else datetime.now(timezone.utc)
        raise SystemExit(main(args.folder, args.key, args.bank_code, args.profile, at))
    except (cep_local.Rejected, OSError, RuntimeError, ValueError) as error:
        print(json.dumps({"status": "REJECTED", "reason": str(error) if isinstance(error, cep_local.Rejected) else "LOCAL_INPUT"}))
        raise SystemExit(1) from None
