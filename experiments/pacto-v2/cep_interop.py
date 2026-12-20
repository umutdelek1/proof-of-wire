"""Exercise both verifiers on one signed synthetic record with no live network calls."""

import base64
import calendar
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET


ROOT = Path(__file__).resolve().parents[2]


def command(*args, data=None):
    return subprocess.run(args, input=data, check=True, capture_output=True).stdout


def interop(verifier, tmp):
    fixture = json.loads((ROOT / "vectors/tw_cases.json").read_text(encoding="utf-8"))
    signed = bytes.fromhex(fixture["cases"]["valid"]["msg"])
    fields = signed[2:-2].decode("ascii").split("|")
    key = ROOT / "deploy/demo-bank/mx-demo-banxico.pem"
    certificate = tmp / "synthetic.pem"
    serial = fields[42]
    command("openssl", "req", "-new", "-x509", "-key", str(key), "-out", str(certificate),
            "-days", "1", "-subj", "/CN=PoW Synthetic Interop", "-set_serial", "0x" + serial.encode("ascii").hex())
    der = command("openssl", "x509", "-in", str(certificate), "-outform", "DER")
    signature = command("openssl", "dgst", "-sha512", "-sign", str(key), data=signed)
    n = int(command("openssl", "rsa", "-in", str(key), "-noout", "-modulus").split(b"=", 1)[1], 16)
    display = dict(payer_account=8, payee_account=13, concept=15, amount=17, payment_date=2, payment_time=3)
    attributes = {name: fields[index] for name, index in display.items()}
    root = ET.Element("SyntheticCEP", {**attributes, "cadenaCDA": signed.decode("ascii"),
                                      "numeroCertificado": serial, "sello": base64.b64encode(signature).decode("ascii")})
    xml = tmp / "synthetic.xml"
    profile = tmp / "profile.json"
    ET.ElementTree(root).write(xml, encoding="utf-8", xml_declaration=True)
    profile.write_text(json.dumps({
        "version": 2, "kind": "synthetic", "root": "SyntheticCEP",
        "signed_attribute": "cadenaCDA", "seal_attribute": "sello", "serial_attribute": "numeroCertificado",
        "serial_format": "ascii-decimal", "algorithm": "rsa-pkcs1-sha512",
        "certificate_sha256": hashlib.sha256(der).hexdigest(), "beneficiary_bank_code": attributes["payee_account"][:3],
        "field_count": len(fields),
        "display": {name: {"path": [], "attribute": name, "index": index} for name, index in display.items()},
    }), encoding="utf-8")
    argv = [sys.executable, "-B", str(verifier), "verify", str(xml), "--certificate", str(certificate), "--profile", str(profile)]
    result = json.loads(command(*argv))
    assert result == {"status": "SIGNATURE_MATCH_PROFILE", "profile": "synthetic",
                      "financial_fields_match": True, "official_cep_validated": False}

    # Only an unsigned XML mirror changes. The local intake must refuse it even though the same
    # raw signed payment is still cryptographically valid for the contract.
    root.set("amount", "1.00")
    ET.ElementTree(root).write(xml, encoding="utf-8", xml_declaration=True)
    mismatch = subprocess.run(argv, capture_output=True, check=False)
    assert mismatch.returncode == 1
    assert json.loads(mismatch.stdout)["reason"] == "FINANCIAL_FIELDS_MISMATCH"

    local_time = datetime.strptime(attributes["payment_date"] + attributes["payment_time"], "%d%m%Y%H%M%S")
    interop_file = tmp / "adapter-input.json"
    interop_file.write_text(json.dumps({
        "n": n.to_bytes(256, "big").hex(), "r2": ((1 << 4096) % n).to_bytes(256, "big").hex(),
        "message": signed.hex(), "signature": signature.hex(), "sha256": hashlib.sha256(signed).hexdigest(),
        "payer": attributes["payer_account"], "payee": attributes["payee_account"], "concept": attributes["concept"],
        "minor": attributes["amount"].replace(".", ""), "payment_time": str(calendar.timegm(local_time.utctimetuple()) + 6 * 3600),
    }), encoding="utf-8")
    print("Local signature and six signed mirrors match. Modified XML amount rejected.", flush=True)
    subprocess.run(["cargo", "test", "--locked", "--release", "-p", "pow_trustless_work", "synthetic_cep_interop",
                    "--", "--ignored"], cwd=ROOT, check=True, env={**os.environ, "POW_CEP_INTEROP": str(interop_file)})


if __name__ == "__main__":
    if len(sys.argv) > 2 or not os.environ.get("TW_WASM"):
        raise SystemExit("Set TW_WASM to the pinned local WASM. Optionally pass another cep_local.py path.")
    verifier = Path(sys.argv[1]) if len(sys.argv) == 2 else ROOT / "tools/cep_local.py"
    with tempfile.TemporaryDirectory(prefix="pow-synthetic-interop-") as folder:
        interop(verifier.resolve(strict=True), Path(folder))
