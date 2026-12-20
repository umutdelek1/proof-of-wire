"""Offline CEP intake and signature interoperability check. Standard library + OpenSSL."""

import argparse
import base64
import binascii
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import xml.etree.ElementTree as ET


MAX_XML = 128 * 1024
ALGORITHMS = {
    "rsa-pkcs1-sha256": ("sha256", "pkcs1"),
    "rsa-pkcs1-sha512": ("sha512", "pkcs1"),
    "rsa-pss-sha256": ("sha256", "pss"),
    "rsa-pss-sha512": ("sha512", "pss"),
}
# How a display attribute renders its signed field. Real CEPs sign ddmmyyyy and HHMMSS but display
# yyyy-mm-dd and HH:MM:SS; every other comparison is exact.
DISPLAY_FORMATS = ("exact", "iso-date", "colon-time")
REQUIRED_DISPLAY = {"payer_account", "payee_account", "amount", "concept", "payment_date", "payment_time"}


class Rejected(Exception):
    """The message is a fixed result code that is safe to print."""


class PrivateParser(argparse.ArgumentParser):
    def error(self, _message):
        self.exit(2, '{"status":"REJECTED","reason":"INVALID_ARGUMENTS"}\n')


def unique_keys(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise Rejected("INVALID_PROFILE")
        out[key] = value
    return out


def local_bytes(filename, limit):
    path = Path(filename)
    if str(path).startswith(("\\\\", "//")):
        raise Rejected("LOCAL_FILE_REQUIRED")
    path = path.resolve(strict=True)
    info = path.stat()
    if str(path).startswith(("\\\\", "//")) or not stat.S_ISREG(info.st_mode):
        raise Rejected("LOCAL_FILE_REQUIRED")
    if not 0 < info.st_size <= limit:
        raise Rejected("FILE_SIZE")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if not 0 < len(data) <= limit:
        raise Rejected("FILE_SIZE")
    return data


class OfflineTree(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = 0

    def doctype(self, _name, _public_id, _system_id):
        raise Rejected("XML_DTD")

    def start(self, tag, attrs):
        self.depth += 1
        if self.depth > 16:
            raise Rejected("XML_DEPTH")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


def document(filename):
    try:
        text = local_bytes(filename, MAX_XML).decode("utf-8-sig")
        declaration = re.match(r"""<\?xml\s+[^?]*\bencoding\s*=\s*(['"])([^'"]+)\1""", text)
        if declaration and declaration[2].lower() != "utf-8":
            raise Rejected("XML_ENCODING")
        return ET.fromstring(text, parser=ET.XMLParser(target=OfflineTree()))
    except (UnicodeError, ET.ParseError):
        raise Rejected("INVALID_XML") from None


def inspect(root):
    fields = ("cadenaCDA", "sello", "numeroCertificado")
    return {
        "status": "INSPECTED",
        "candidate_root": root.tag.rsplit("}", 1)[-1] == "SPEI_Tercero",
        "candidate_fields_present": all(bool(root.get(field)) for field in fields),
    }


def load_profile(filename):
    try:
        profile = json.loads(local_bytes(filename, 8 * 1024), object_pairs_hook=unique_keys)
    except (UnicodeError, ValueError):
        raise Rejected("INVALID_PROFILE") from None
    if not isinstance(profile, dict) or type(profile.get("version")) is not int or profile["version"] not in (2, 3):
        raise Rejected("INVALID_PROFILE")
    text_fields = {"kind", "root", "signed_attribute", "seal_attribute", "serial_attribute",
                   "serial_format", "algorithm", "beneficiary_bank_code"}
    if profile["version"] == 2:
        # Version 2: the whole signed attribute is signed and the key comes from a pinned certificate.
        if set(profile) != text_fields | {"version", "field_count", "display", "certificate_sha256"}:
            raise Rejected("INVALID_PROFILE")
        if not isinstance(profile["certificate_sha256"], str) or not isinstance(profile["display"], dict):
            raise Rejected("INVALID_PROFILE")
        if not REQUIRED_DISPLAY <= profile["display"].keys() <= REQUIRED_DISPLAY | {"reference_number", "tracking_key", "currency"}:
            raise Rejected("INVALID_PROFILE")
        for binding in profile["display"].values():
            if not isinstance(binding, dict) or set(binding) != {"path", "attribute", "index"}:
                raise Rejected("INVALID_PROFILE")
        pin = profile.pop("certificate_sha256")
        profile = {**profile, "signed_text": "attribute", "serial_index": None, "unbound": [],
                   "key": {"source": "certificate", "sha256": pin},
                   "display": {name: {**binding, "format": "exact"} for name, binding in profile["display"].items()}}
    elif set(profile) != text_fields | {"version", "field_count", "display", "signed_text", "key", "serial_index", "unbound"}:
        raise Rejected("INVALID_PROFILE")
    if any(not isinstance(profile[field], str) or not profile[field] for field in text_fields):
        raise Rejected("INVALID_PROFILE")
    attributes = {profile[field] for field in ("signed_attribute", "seal_attribute", "serial_attribute")}
    key = profile["key"]
    if (len(attributes) != 3 or profile["kind"] not in ("synthetic", "candidate") or
            profile["algorithm"] not in ALGORITHMS or profile["serial_format"] not in ("hex", "ascii-decimal") or
            profile["signed_text"] not in ("attribute", "attribute-before-seal") or
            not re.fullmatch(r"[0-9]{3}", profile["beneficiary_bank_code"]) or not isinstance(key, dict) or
            key.get("source") not in ("certificate", "public-key") or
            set(key) != ({"source", "sha256"} if key["source"] == "certificate" else {"source", "sha256", "serial"}) or
            not isinstance(key["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", key["sha256"]) or
            (key["source"] == "public-key" and (not isinstance(key["serial"], str) or not re.fullmatch(
                r"[0-9A-Fa-f]{1,64}" if profile["serial_format"] == "hex" else r"[0-9]{1,64}", key["serial"])))):
        raise Rejected("INVALID_PROFILE")
    display, field_count, serial_index = profile["display"], profile["field_count"], profile["serial_index"]
    if (type(field_count) is not int or not 6 <= field_count <= 64 or not isinstance(display, dict) or
            not REQUIRED_DISPLAY <= display.keys() or len(display) > 32 or
            any(not re.fullmatch(r"[a-z][a-z0-9_]{0,31}", name) for name in display) or
            (serial_index is not None and (type(serial_index) is not int or not 0 <= serial_index < field_count)) or
            # A bare key has no certificate serial: only a signed serial field makes its pinned serial mean anything.
            (key["source"] == "public-key" and serial_index is None)):
        raise Rejected("INVALID_PROFILE")
    positions, locations = {serial_index}, {((), attribute) for attribute in attributes}

    def location(entry, keys):
        if not isinstance(entry, dict) or set(entry) != keys:
            raise Rejected("INVALID_PROFILE")
        path, attribute = entry["path"], entry["attribute"]
        if not isinstance(path, list) or len(path) > 15 or any(not isinstance(tag, str) or not tag for tag in path):
            raise Rejected("INVALID_PROFILE")
        if not isinstance(attribute, str) or not attribute or (tuple(path), attribute) in locations:
            raise Rejected("INVALID_PROFILE")
        locations.add((tuple(path), attribute))

    for binding in display.values():
        location(binding, {"path", "attribute", "index", "format"})
        index = binding["index"]
        if type(index) is not int or not 0 <= index < field_count or index in positions or binding["format"] not in DISPLAY_FORMATS:
            raise Rejected("INVALID_PROFILE")
        positions.add(index)
    # Unbound attributes are tolerated in the XML but never compared, displayed or trusted.
    if not isinstance(profile["unbound"], list) or len(profile["unbound"]) > 32:
        raise Rejected("INVALID_PROFILE")
    for entry in profile["unbound"]:
        location(entry, {"path", "attribute"})
    return profile


def rendered(binding, signed_field, shown):
    if shown is None:
        return False
    if binding["format"] == "iso-date":
        return re.fullmatch(r"[0-9]{8}", signed_field) is not None and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", shown) is not None \
            and shown == f"{signed_field[4:]}-{signed_field[2:4]}-{signed_field[:2]}"
    if binding["format"] == "colon-time":
        return re.fullmatch(r"[0-9]{6}", signed_field) is not None and \
            shown == f"{signed_field[:2]}:{signed_field[2:4]}:{signed_field[4:]}"
    return shown == signed_field


def bound_financial_fields(root, profile, signed, declared):
    # This candidate format checks an explicitly described pipe-delimited payload.
    # Exact matching avoids introducing unauthenticated trimming or Unicode normalization rules.
    if not signed.startswith("||") or not signed.endswith("||"):
        raise Rejected("SIGNED_PAYLOAD_FORMAT")
    fields = signed[2:-2].split("|")
    if len(fields) != profile["field_count"]:
        raise Rejected("SIGNED_PAYLOAD_FORMAT")
    # Bound attributes must be present; unbound ones may be present or absent.
    required = {(): {profile["signed_attribute"], profile["seal_attribute"], profile["serial_attribute"]}}
    optional = {}
    for group, entries in ((required, profile["display"].values()), (optional, profile["unbound"])):
        for binding in entries:
            path = tuple(binding["path"])
            for length in range(1, len(path) + 1):
                required.setdefault(path[:length], set())
                optional.setdefault(path[:length], set())
            group.setdefault(path, set()).add(binding["attribute"])
    nodes = {}

    def visit(element, path):
        if path in nodes or path not in required:
            raise Rejected("XML_DISPLAY_SHAPE")
        if not required[path] <= set(element.attrib) <= required[path] | optional.get(path, set()) or                 (element.text or "").strip() or (element.tail or "").strip():
            raise Rejected("XML_DISPLAY_SHAPE")
        nodes[path] = element
        for child in element:
            visit(child, (*path, child.tag))

    visit(root, ())
    for binding in profile["display"].values():
        node = nodes.get(tuple(binding["path"]))
        if node is None or not rendered(binding, fields[binding["index"]], node.get(binding["attribute"])):
            raise Rejected("FINANCIAL_FIELDS_MISMATCH")
    if profile["serial_index"] is not None and fields[profile["serial_index"]] != declared:
        raise Rejected("CERTIFICATE_SERIAL_MISMATCH")
    payee = fields[profile["display"]["payee_account"]["index"]]
    if not re.fullmatch(r"[0-9]{18}", payee) or payee[:3] != profile["beneficiary_bank_code"]:
        raise Rejected("CERTIFICATE_SCOPE_MISMATCH")


def openssl(args, data):
    try:
        return subprocess.run(["openssl", *args], input=data, capture_output=True, check=False, timeout=10)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        raise Rejected("OPENSSL_UNAVAILABLE") from None


def certificate(filename, profile, at):
    raw = local_bytes(filename, 32 * 1024)
    # Use PEM on stdin so OpenSSL builds with a text-mode stdin also handle a DER input file.
    pem = raw if raw.startswith(b"-----BEGIN CERTIFICATE-----") else (
        b"-----BEGIN CERTIFICATE-----\n" + base64.encodebytes(raw) + b"-----END CERTIFICATE-----\n")
    der = openssl(["x509", "-inform", "PEM", "-outform", "DER"], pem)
    if der.returncode != 0:
        raise Rejected("INVALID_CERTIFICATE")
    if hashlib.sha256(der.stdout).hexdigest() != profile["key"]["sha256"]:
        raise Rejected("CERTIFICATE_PIN_MISMATCH")
    details = openssl(["x509", "-inform", "PEM", "-noout", "-serial", "-dates", "-pubkey"], pem)
    if details.returncode != 0:
        raise Rejected("INVALID_CERTIFICATE")
    try:
        metadata = dict(line.split("=", 1) for line in details.stdout.decode("ascii").splitlines() if "=" in line)
        start = datetime.strptime(metadata["notBefore"], "%b %d %H:%M:%S %Y GMT").replace(tzinfo=timezone.utc)
        end = datetime.strptime(metadata["notAfter"], "%b %d %H:%M:%S %Y GMT").replace(tzinfo=timezone.utc)
        serial = metadata["serial"]
        if profile["serial_format"] == "ascii-decimal":
            serial = bytes.fromhex(serial).decode("ascii")
            if not re.fullmatch(r"[0-9]+", serial):
                raise ValueError()
        else:
            serial = format(int(serial, 16), "x")
        public_key = re.search(rb"-----BEGIN PUBLIC KEY-----.*?-----END PUBLIC KEY-----", details.stdout, re.DOTALL)
        if public_key is None:
            raise ValueError()
    except (KeyError, ValueError, UnicodeError):
        raise Rejected("INVALID_CERTIFICATE_METADATA") from None
    if not start <= at <= end:
        raise Rejected("CERTIFICATE_OUTSIDE_INTERVAL")
    return serial, public_key[0] + b"\n"


def public_key(filename, profile):
    # A bare key has no validity interval or issuer. The profile pins its SubjectPublicKeyInfo and serial.
    raw = local_bytes(filename, 16 * 1024)
    pem = raw if raw.startswith(b"-----BEGIN PUBLIC KEY-----") else (
        b"-----BEGIN PUBLIC KEY-----\n" + base64.encodebytes(raw) + b"-----END PUBLIC KEY-----\n")
    der = openssl(["pkey", "-pubin", "-inform", "PEM", "-outform", "DER"], pem)
    if der.returncode != 0:
        raise Rejected("INVALID_PUBLIC_KEY")
    if hashlib.sha256(der.stdout).hexdigest() != profile["key"]["sha256"]:
        raise Rejected("PUBLIC_KEY_PIN_MISMATCH")
    serial = profile["key"]["serial"]
    if profile["serial_format"] == "hex":
        serial = serial.lower().lstrip("0") or "0"
    # Rebuild the PEM from the pinned DER here: binary data never goes to OpenSSL on stdin.
    return serial, b"-----BEGIN PUBLIC KEY-----\n" + base64.encodebytes(der.stdout) + b"-----END PUBLIC KEY-----\n"


def verify(root, key_path, key_source, profile, at):
    if root.tag != profile["root"]:
        raise Rejected("ROOT_MISMATCH")
    signed, seal, declared = [root.get(profile[field]) for field in
                              ("signed_attribute", "seal_attribute", "serial_attribute")]
    if not signed or not seal or not declared:
        raise Rejected("MISSING_PROFILE_FIELD")
    if key_source != profile["key"]["source"]:
        raise Rejected("KEY_SOURCE_MISMATCH")
    if key_source == "public-key" and at is not None:
        raise Rejected("CERTIFICATE_TIME_UNUSED")
    if profile["signed_text"] == "attribute-before-seal":
        # Real CEPs append the seal to the original string; the signature covers everything before it.
        if len(signed) <= len(seal) or not signed.endswith(seal):
            raise Rejected("SIGNED_PAYLOAD_FORMAT")
        signed = signed[: -len(seal)]
    raw_declared = declared
    if profile["serial_format"] == "hex":
        if not re.fullmatch(r"[0-9a-fA-F]+", declared):
            raise Rejected("CERTIFICATE_SERIAL_MISMATCH")
        declared = declared.lower().lstrip("0") or "0"
    elif not re.fullmatch(r"[0-9]+", declared):
        raise Rejected("CERTIFICATE_SERIAL_MISMATCH")
    try:
        signature = base64.b64decode(seal, validate=True)
    except (ValueError, binascii.Error):
        raise Rejected("INVALID_SEAL_ENCODING") from None
    if key_source == "certificate":
        serial, key_pem = certificate(key_path, profile, at or datetime.now(timezone.utc))
    else:
        serial, key_pem = public_key(key_path, profile)
    if serial != declared:
        raise Rejected("CERTIFICATE_SERIAL_MISMATCH")

    digest, padding = ALGORITHMS[profile["algorithm"]]
    options = ["-sigopt", f"rsa_padding_mode:{padding}"]
    if padding == "pss":
        options += ["-sigopt", f"rsa_mgf1_md:{digest}", "-sigopt", "rsa_pss_saltlen:digest"]
    # The signed record is passed in memory on stdin, never written to a file or printed.
    # OpenSSL's CLI reads the public key and detached seal from local temporary files.
    with tempfile.TemporaryDirectory(prefix="pow-cep-") as tmp:
        pem_path, sig_path = Path(tmp, "key.pem"), Path(tmp, "seal.bin")
        pem_path.write_bytes(key_pem)
        sig_path.write_bytes(signature)
        result = openssl(["dgst", f"-{digest}", "-verify", str(pem_path), "-signature", str(sig_path), *options],
                         signed.encode("utf-8"))
    if result.returncode != 0:
        raise Rejected("SIGNATURE_MISMATCH")
    bound_financial_fields(root, profile, signed, raw_declared)
    result = {"status": "SIGNATURE_MATCH_PROFILE", "profile": profile["kind"],
              "financial_fields_match": True, "official_cep_validated": False}
    if profile["version"] == 3:
        # A pinned bare key proves which key signed, not who holds it or whether it was valid then.
        result["key_source"] = key_source
        result["unbound_attributes_ignored"] = len(profile["unbound"])
    return result


def main(argv=None):
    parser = PrivateParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("inspect", help="Check XML intake and candidate fields").add_argument("xml")
    verify_args = actions.add_parser("verify", help="Check a pinned, explicit embedded-byte profile")
    verify_args.add_argument("xml")
    key_args = verify_args.add_mutually_exclusive_group(required=True)
    key_args.add_argument("--certificate")
    key_args.add_argument("--public-key", help="Version 3 profiles with a pinned key instead of a certificate")
    verify_args.add_argument("--profile", required=True)
    verify_args.add_argument("--at", help="Independently selected certificate check time in UTC, e.g. 2026-12-20T12:00:00Z")
    args = parser.parse_args(argv)
    try:
        root = document(args.xml)
        if args.action == "inspect":
            result = inspect(root)
        else:
            at = None
            if args.at:
                try:
                    at = datetime.strptime(args.at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                except ValueError:
                    raise Rejected("INVALID_UTC_TIME") from None
            source = "certificate" if args.certificate else "public-key"
            result = verify(root, args.certificate or args.public_key, source, load_profile(args.profile), at)
    except (Rejected, OSError, RuntimeError) as error:
        print(json.dumps({"status": "REJECTED", "reason": str(error) if isinstance(error, Rejected) else "LOCAL_IO"}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
