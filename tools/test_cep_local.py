import base64
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

from cep_local import main


class LocalCepTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.folder = Path(tmp.name)
        cls.cert = cls.folder / "test.pem"
        key = cls.folder / "key.pem"
        subprocess.run([
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key),
            "-out", str(cls.cert), "-days", "1", "-subj", "/CN=PoW Synthetic Test", "-set_serial", "0x30313233",
        ], check=True, capture_output=True)
        der = subprocess.run(["openssl", "x509", "-in", str(cls.cert), "-outform", "DER"],
                             check=True, capture_output=True).stdout
        cls.der = cls.folder / "test.cer"
        cls.der.write_bytes(der)
        cls.values = ("000000000000000001", "000000000000000002", "12.00", "SYNTHETIC-ONLY & café\r\n", "2026-01-02", "12:30:00")
        cls.signed = "||" + "|".join(cls.values) + "||"
        signed_path = cls.folder / "synthetic-bytes.txt"
        signed_path.write_bytes(cls.signed.encode())
        cls.base_profile = {
            "version": 2, "kind": "synthetic", "root": "{urn:pow:synthetic}Cep", "signed_attribute": "cadenaCDA",
            "seal_attribute": "sello", "serial_attribute": "numeroCertificado", "serial_format": "ascii-decimal",
            "algorithm": "rsa-pkcs1-sha512", "certificate_sha256": hashlib.sha256(der).hexdigest(),
            "beneficiary_bank_code": "000", "field_count": 6,
            "display": {
                "payer_account": {"path": ["{urn:pow:synthetic}Payer"], "attribute": "account", "index": 0},
                "payee_account": {"path": ["{urn:pow:synthetic}Payee"], "attribute": "account", "index": 1},
                "amount": {"path": [], "attribute": "amount", "index": 2},
                "concept": {"path": [], "attribute": "concept", "index": 3},
                "payment_date": {"path": [], "attribute": "date", "index": 4},
                "payment_time": {"path": [], "attribute": "time", "index": 5},
            },
        }
        cls.signatures = {}
        for algorithm, options in {
            "rsa-pkcs1-sha512": [],
            "rsa-pss-sha512": ["-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_mgf1_md:sha512", "-sigopt", "rsa_pss_saltlen:digest"],
        }.items():
            signed = subprocess.run(["openssl", "dgst", "-sha512", "-sign", str(key), *options, str(signed_path)],
                                    check=True, capture_output=True).stdout
            cls.signatures[algorithm] = base64.b64encode(signed).decode()
        cls.public_key = cls.folder / "public.pem"
        subprocess.run(["openssl", "pkey", "-in", str(key), "-pubout", "-out", str(cls.public_key)], check=True, capture_output=True)
        spki = subprocess.run(["openssl", "pkey", "-in", str(key), "-pubout", "-outform", "DER"], check=True, capture_output=True).stdout
        # A synthetic record in the layout of public real CEPs: 43 fields, the certificate serial last, the
        # seal appended to the original string, the date and time rendered differently in the XML.
        fields = ["NA"] * 43
        fields[1] = fields[2] = "02012026"
        fields[3], fields[8], fields[13] = "123000", "000000000000000001", "000000000000000002"
        fields[15], fields[17], fields[42] = "SYNTHETIC-ONLY concept", "1234.5", "0123"
        cls.real_signed = "||" + "|".join(fields) + "||"
        real_path = cls.folder / "real-layout.txt"
        real_path.write_bytes(cls.real_signed.encode())
        cls.real_seal = base64.b64encode(subprocess.run(["openssl", "dgst", "-sha512", "-sign", str(key), str(real_path)],
                                                        check=True, capture_output=True).stdout).decode()
        cls.real_profile = {
            "version": 3, "kind": "synthetic", "root": "SPEI_Tercero", "signed_attribute": "cadenaCDA",
            "seal_attribute": "sello", "serial_attribute": "numeroCertificado", "serial_format": "ascii-decimal",
            "algorithm": "rsa-pkcs1-sha512", "beneficiary_bank_code": "000", "field_count": 43,
            "signed_text": "attribute-before-seal", "serial_index": 42,
            "key": {"source": "public-key", "sha256": hashlib.sha256(spki).hexdigest(), "serial": "0123"},
            "unbound": [{"path": [], "attribute": "claveRastreo"}, {"path": ["Ordenante"], "attribute": "TipoCuenta"},
                        {"path": ["Beneficiario"], "attribute": "TipoCuenta"}],
            "display": {
                "payer_account": {"path": ["Ordenante"], "attribute": "Cuenta", "index": 8, "format": "exact"},
                "payee_account": {"path": ["Beneficiario"], "attribute": "Cuenta", "index": 13, "format": "exact"},
                "amount": {"path": ["Beneficiario"], "attribute": "MontoPago", "index": 17, "format": "exact"},
                "concept": {"path": ["Beneficiario"], "attribute": "Concepto", "index": 15, "format": "exact"},
                "payment_date": {"path": [], "attribute": "FechaOperacion", "index": 1, "format": "iso-date"},
                "payment_time": {"path": [], "attribute": "Hora", "index": 3, "format": "colon-time"},
            },
        }

    def invoke(self, xml, profile=None, at=None, serial="0123", seal=None, certificate=None, alter=None):
        xml_path = self.folder / "test.xml"
        if isinstance(xml, bytes):
            xml_path.write_bytes(xml)
        else:
            algorithm = (profile or self.base_profile)["algorithm"]
            root = ET.Element("{urn:pow:synthetic}Cep", {"cadenaCDA": xml, "sello": seal or self.signatures[algorithm],
                                                         "numeroCertificado": serial, "amount": self.values[2],
                                                         "concept": self.values[3], "date": self.values[4], "time": self.values[5]})
            ET.SubElement(root, "{urn:pow:synthetic}Payer", {"account": self.values[0]})
            ET.SubElement(root, "{urn:pow:synthetic}Payee", {"account": self.values[1]})
            if alter:
                alter(root)
            ET.ElementTree(root).write(xml_path, encoding="utf-8", xml_declaration=True)
        argv = ["inspect", str(xml_path)]
        if profile is not None:
            profile_path = self.folder / "profile.json"
            profile_path.write_text(json.dumps(profile), encoding="utf-8")
            argv = ["verify", str(xml_path), "--certificate", str(certificate or self.cert), "--profile", str(profile_path)]
            if at:
                argv += ["--at", at]
        output = io.StringIO()
        with redirect_stdout(output):
            code = main(argv)
        self.assertNotIn("SYNTHETIC-ONLY", output.getvalue())
        self.assertNotIn(self.values[1], output.getvalue())
        self.assertNotIn(str(self.folder), output.getvalue())
        self.assertNotIn(serial, output.getvalue())
        return code, json.loads(output.getvalue())

    def invoke_real(self, profile=None, alter=None, signed=None, key=None, at=None):
        root = ET.Element("SPEI_Tercero", {"FechaOperacion": "2026-01-02", "Hora": "12:30:00", "claveRastreo": "SYNTHETIC-ONLY-1",
                                           "numeroCertificado": "0123", "cadenaCDA": (signed or self.real_signed) + self.real_seal,
                                           "sello": self.real_seal})
        ET.SubElement(root, "Ordenante", {"Cuenta": "000000000000000001", "TipoCuenta": "40"})
        ET.SubElement(root, "Beneficiario", {"Cuenta": "000000000000000002", "Concepto": "SYNTHETIC-ONLY concept",
                                             "MontoPago": "1234.5", "TipoCuenta": "40"})
        if alter:
            alter(root)
        xml_path, profile_path = self.folder / "real.xml", self.folder / "real-profile.json"
        ET.ElementTree(root).write(xml_path, encoding="utf-8", xml_declaration=True)
        profile_path.write_text(json.dumps(profile or self.real_profile), encoding="utf-8")
        argv = ["verify", str(xml_path), *(key or ["--public-key", str(self.public_key)]), "--profile", str(profile_path)]
        output = io.StringIO()
        with redirect_stdout(output):
            code = main(argv + (["--at", at] if at else []))
        for private in ("SYNTHETIC-ONLY", "000000000000000002", "0123", str(self.folder)):
            self.assertNotIn(private, output.getvalue())
        return code, json.loads(output.getvalue())

    def test_real_layout_with_pinned_public_key(self):
        accepted = {"status": "SIGNATURE_MATCH_PROFILE", "profile": "synthetic", "financial_fields_match": True,
                    "official_cep_validated": False, "key_source": "public-key", "unbound_attributes_ignored": 3}
        self.assertEqual(self.invoke_real(), (0, accepted))
        # The tracking key is outside the signed string, so the tool neither compares nor reports it.
        self.assertEqual(self.invoke_real(alter=lambda root: root.set("claveRastreo", "OTHER")), (0, accepted))
        # Unbound attributes are optional: a document without them is still checked in full.
        def drop(root):
            del root.attrib["claveRastreo"]
            del root.find("Beneficiario").attrib["TipoCuenta"]
        self.assertEqual(self.invoke_real(alter=drop), (0, accepted))
        pinned = {**self.real_profile, "key": {"source": "certificate", "sha256": self.base_profile["certificate_sha256"]}}
        self.assertEqual(self.invoke_real(pinned, key=["--certificate", str(self.cert)]),
                         (0, {**accepted, "key_source": "certificate"}))

    def test_certified_soroban_intake_requires_the_same_signed_layout(self):
        path = Path(__file__).resolve().parents[1] / "experiments/pacto-v2/cep_private_check.py"
        spec = importlib.util.spec_from_file_location("cep_private_check", path)
        runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(runner)
        profile = {**self.real_profile, "key": {"source": "certificate", "sha256": self.base_profile["certificate_sha256"]}}
        result, _ = self.invoke_real(profile, key=["--certificate", str(self.cert)])
        self.assertEqual(result, 0)
        profile_path = self.folder / "real-profile.json"
        loaded = runner.certified_profile(profile_path, "000")
        root = runner.cep_local.document(self.folder / "real.xml")
        entry = runner.record(root, "000")
        self.assertEqual(bytes.fromhex(entry["message"]), self.real_signed.encode("utf-8"))
        self.assertEqual(entry["minor"], "123450")
        root.find("Beneficiario").set("MontoPago", "9999.9")
        with self.assertRaisesRegex(runner.cep_local.Rejected, "FINANCIAL_FIELDS_MISMATCH"):
            runner.cep_local.verify(root, str(self.cert), "certificate", loaded, None)
        profile["display"] = {**profile["display"], "payment_date": {**profile["display"]["payment_date"], "index": 2}}
        profile_path.write_text(json.dumps(profile), encoding="utf-8")
        with self.assertRaisesRegex(runner.cep_local.Rejected, "SOROBAN_PROFILE_MISMATCH"):
            runner.certified_profile(profile_path, "000")

    def test_real_layout_rejections(self):
        def attribute(path, name, value):
            return lambda root: (root.find(path) if path else root).set(name, value)
        for alter, reason in [
            (attribute("", "Hora", "12:31:00"), "FINANCIAL_FIELDS_MISMATCH"),
            (attribute("", "Hora", "123000"), "FINANCIAL_FIELDS_MISMATCH"),
            (attribute("", "FechaOperacion", "2026-02-01"), "FINANCIAL_FIELDS_MISMATCH"),
            (attribute("Beneficiario", "MontoPago", "1234.50"), "FINANCIAL_FIELDS_MISMATCH"),
            (attribute("", "numeroCertificado", "0124"), "CERTIFICATE_SERIAL_MISMATCH"),
            (attribute("", "cadenaCDA", self.real_signed), "SIGNED_PAYLOAD_FORMAT"),
            (attribute("Ordenante", "Extra", "1"), "XML_DISPLAY_SHAPE"),
        ]:
            with self.subTest(reason=reason, alter=alter):
                self.assert_rejected(self.invoke_real(alter=alter), reason)
        # The declared serial matches the pin but not the serial inside the signed string.
        self.assert_rejected(self.invoke_real({**self.real_profile, "key": {**self.real_profile["key"], "serial": "0124"}},
                                              alter=attribute("", "numeroCertificado", "0124")), "CERTIFICATE_SERIAL_MISMATCH")
        self.assert_rejected(self.invoke_real(signed=self.real_signed.replace("1234.5", "1234.6")), "SIGNATURE_MISMATCH")
        self.assert_rejected(self.invoke_real({**self.real_profile, "key": {**self.real_profile["key"], "sha256": "0" * 64}}),
                             "PUBLIC_KEY_PIN_MISMATCH")
        self.assert_rejected(self.invoke_real(key=["--certificate", str(self.cert)]), "KEY_SOURCE_MISMATCH")
        self.assert_rejected(self.invoke_real(at="2026-01-02T00:00:00Z"), "CERTIFICATE_TIME_UNUSED")
        self.assert_rejected(self.invoke_real({**self.real_profile, "unbound": self.real_profile["unbound"][1:]}), "XML_DISPLAY_SHAPE")
        self.assert_rejected(self.invoke_real({**self.real_profile, "beneficiary_bank_code": "001"}), "CERTIFICATE_SCOPE_MISMATCH")

    def test_real_layout_profile_is_strict(self):
        display = self.real_profile["display"]
        for profile in [
            {**self.real_profile, "display": {**display, "payment_time": {**display["payment_time"], "format": "digits"}}},
            {**self.real_profile, "unbound": [*self.real_profile["unbound"], {"path": [], "attribute": "Hora"}]},
            {**self.real_profile, "serial_index": 17},
            {**self.real_profile, "signed_text": "after-seal"},
            {**self.real_profile, "key": {**self.real_profile["key"], "serial": ""}},
            {**self.real_profile, "key": {"source": "certificate", "sha256": "0" * 64, "serial": "0123"}},
            {**self.real_profile, "display": {**display, "Payer": display["payer_account"]}},
            {**self.real_profile, "certificate_sha256": "0" * 64},
            # A bare key's pinned serial must be tied to a signed field and match the serial format.
            {**self.real_profile, "serial_index": None},
            {**self.real_profile, "key": {**self.real_profile["key"], "serial": "abc"}},
        ]:
            with self.subTest(profile=profile):
                self.assert_rejected(self.invoke_real(profile), "INVALID_PROFILE")

    def test_offline_xml_intake(self):
        for xml, reason in [
            (b"<!DOCTYPE Cep><Cep/>", "XML_DTD"),
            (b"<a>" * 17 + b"</a>" * 17, "XML_DEPTH"),
            (b"<a>" + b" " * (128 * 1024) + b"</a>", "FILE_SIZE"),
            (b"<a", "INVALID_XML"),
            (b"<?xml version='1.0' encoding='ISO-8859-1'?><a/>", "XML_ENCODING"),
        ]:
            with self.subTest(reason=reason):
                self.assertEqual(self.invoke(xml), (1, {"status": "REJECTED", "reason": reason}))
        code, result = self.invoke(b'<SPEI_Tercero cadenaCDA="x" sello="a" numeroCertificado="b"/>')
        self.assertEqual((code, result), (0, {"status": "INSPECTED", "candidate_root": True, "candidate_fields_present": True}))

    def test_synthetic_pkcs1_and_pss_with_utf8_and_xml_entities(self):
        for algorithm in self.signatures:
            with self.subTest(algorithm=algorithm):
                cert = self.der if algorithm == "rsa-pss-sha512" else self.cert
                code, result = self.invoke(self.signed, {**self.base_profile, "algorithm": algorithm}, certificate=cert)
                self.assertEqual(code, 0)
                self.assertEqual(result, {"status": "SIGNATURE_MATCH_PROFILE", "profile": "synthetic",
                                          "financial_fields_match": True, "official_cep_validated": False})

    def test_reject_changes_or_unpinned_certificate(self):
        checks = [
            (self.invoke(self.signed + " ", self.base_profile), "SIGNATURE_MISMATCH"),
            (self.invoke(self.signed, {**self.base_profile, "certificate_sha256": "0" * 64}), "CERTIFICATE_PIN_MISMATCH"),
            (self.invoke(self.signed, self.base_profile, serial="9999"), "CERTIFICATE_SERIAL_MISMATCH"),
            (self.invoke(self.signed, self.base_profile, serial="０１２３"), "CERTIFICATE_SERIAL_MISMATCH"),
            (self.invoke(self.signed, self.base_profile, at="2000-01-01T00:00:00Z"), "CERTIFICATE_OUTSIDE_INTERVAL"),
            (self.invoke(self.signed, self.base_profile, seal="!"), "INVALID_SEAL_ENCODING"),
            (self.invoke(self.signed, {**self.base_profile, "root": "Cep"}), "ROOT_MISMATCH"),
            (self.invoke(self.signed, {**self.base_profile, "algorithm": "rsa-pss-sha512"},
                         seal=self.signatures["rsa-pkcs1-sha512"]), "SIGNATURE_MISMATCH"),
        ]
        for actual, reason in checks:
            with self.subTest(reason=reason):
                self.assertEqual(actual, (1, {"status": "REJECTED", "reason": reason}))

    def test_reject_unsigned_display_changes_and_ambiguous_xml(self):
        for field, binding in self.base_profile["display"].items():
            def replace(root):
                node = root.find(binding["path"][0]) if binding["path"] else root
                node.set(binding["attribute"], "SYNTHETIC-ONLY")
            with self.subTest(field=field):
                self.assert_rejected(self.invoke(self.signed, self.base_profile, alter=replace), "FINANCIAL_FIELDS_MISMATCH")
        for tag in ("{urn:pow:synthetic}Payee", "{urn:other}Payee"):
            with self.subTest(tag=tag):
                self.assert_rejected(self.invoke(self.signed, self.base_profile, alter=lambda root:
                    ET.SubElement(root, tag, {"account": self.values[1]})), "XML_DISPLAY_SHAPE")
        self.assert_rejected(self.invoke(b'<Cep amount="1" amount="2"/>'), "INVALID_XML")
        self.assert_rejected(self.invoke(self.signed, self.base_profile,
            alter=lambda root: root.set("{urn:other}amount", self.values[2])), "XML_DISPLAY_SHAPE")

    def test_reject_canonicalization_changes_and_wrong_certificate_scope(self):
        self.assert_rejected(self.invoke(self.signed.replace("é", "e\u0301"), self.base_profile), "SIGNATURE_MISMATCH")
        self.assert_rejected(self.invoke(self.signed, self.base_profile,
            alter=lambda root: root.set("concept", root.get("concept").strip())), "FINANCIAL_FIELDS_MISMATCH")
        self.assert_rejected(self.invoke(self.signed, {**self.base_profile, "beneficiary_bank_code": "001"}), "CERTIFICATE_SCOPE_MISMATCH")

    def test_cli_argument_errors_do_not_echo_private_values(self):
        error = io.StringIO()
        with redirect_stderr(error), self.assertRaises(SystemExit):
            main(["inspect", "unused.xml", "--invalid", "SYNTHETIC-ONLY"])
        self.assertEqual(json.loads(error.getvalue()), {"status": "REJECTED", "reason": "INVALID_ARGUMENTS"})

    def assert_rejected(self, actual, reason):
        self.assertEqual(actual, (1, {"status": "REJECTED", "reason": reason}))

if __name__ == "__main__":
    unittest.main()
