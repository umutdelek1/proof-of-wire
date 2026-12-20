# Local CEP compatibility checks

The local harness checks a user-selected XML against an explicit signature profile and a pinned X.509 certificate or public key. It has no dependency on the Proof of Wire website, Stellar RPC, or a bank data service. The test suite generates synthetic receipts and a disposable key. The repository contains no real CEP and no field value from one.

## What the official sources establish

| Subject | Evidence and remaining question |
|---|---|
| **CEP XML and seal** | Banco de México describes XML and PDF CEPs. Its CEP material identifies a certificate serial, original string, and digital seal. The public validator accepts XML. The reviewed Banxico materials did not establish a current standalone CEP XSD, exact signed byte encoding for each active profile, or a permission-cleared real CEP fixture. The next section records what public real documents show. [CEP portal](https://www.banxico.org.mx/cep/) · [Official validator](https://www.banxico.org.mx/cep-validador-beta/) · [Banxico FAQ](https://www.banxico.org.mx/footer-es/preguntas-frecuentes-dudas-ba.html) |
| **Related but distinct schema** | SAT's SPEI Tercero a Tercero complement describes `SPEI_Tercero`, `cadenaCDA`, `sello`, and `numeroCertificado`. It is a CFDI complement. Use it as a lead for field names and test intake, without treating it as a versioned schema for Banxico's current standalone CEP portal. XML canonicalization of the full document is a separate operation from extracting and verifying a signed original string. [SAT schema documentation](https://wwwmatnp.sat.gob.mx/cs/Satellite?blobcol=urldata&blobkey=id&blobtable=MungoBlobs&blobwhere=1705376733464&ssbinary=true) |
| **Certificates and algorithms** | Banxico publishes IES authority certificates and describes certificate lookup and export in WebSecBM. Its security manual describes RSA-PSS with SHA-256 or SHA-512 in its robust suite and a separate PKCS#1 v1.5 legacy suite. Those descriptions do not identify the profile or leaf certificate for a particular CEP. Preserve the source, certificate serial, authorization evidence, and applicable status for each real profile. [IES certificate list](https://www.banxico.org.mx/servicios/certificados-ies-firma-electr.html) · [WebSecBM manual](https://www.banxico.org.mx/servicios/d/%7B8DCA7432-6547-A806-BCBF-9E686BED35CC%7D.pdf) |

### Evidence required to admit a production profile

1. Obtain XML from an authorized holder and independently obtain the matching leaf certificate. Record its chain, which institution and payment rail it is authorized for, its status at the signing time and the issuer's revocation procedure. The public IES list is a starting point for verifying authority.
2. Confirm the exact original signed bytes and financial field meanings against the official validator using a holder-approved comparison. Keep the outcome, profile version and certificate fingerprint, without attaching the document. Banxico distinguishes the sender's numeric reference from the SPEI tracking key. PoW uses the signed payment concept for its order reference and must confirm bank clients preserve it exactly. [Official CEP validator](https://www.banxico.org.mx/validador-cep-spei/) · [MI SPEI](https://www.banxico.org.mx/servicios/mi-spei_-transferencias-ban.html)
3. Run `python3 -I -B experiments/pacto-v2/cep_private_check.py /private/cep /private/leaf.pem 012 --profile /private/cep-profile.json` with the pinned local WASM (see the [lab run commands](../experiments/pacto-v2/README.md#reproduce)). Replace `012` with the independently established bank scope. This verifies the XML and pin before handing the same signed bytes to the offline Soroban check. The XML operation date and signed payment calendar date remain separate. Include bank and calendar-date coverage, one- and two-decimal amounts, and the behavior when either account is absent. Keep raw files and account fields local. Mark a profile unapproved until the official and local outcomes agree.

No redistribution-authorized XML fixture, per-CEP XSD or applicable CEP leaf certificate was identified in the official sources checked here. CI uses a generated certificate and synthetic CEP. A passing CI result establishes interoperability for that fixture.
| **Payment identifiers and time** | *Concepto del pago* is entered by the sender as descriptive text. *Referencia numérica* is a separate identifier of up to seven digits. *Clave de rastreo* is supplied by the bank. Verify that the intended concept arrives in the signed data for each supported institution and channel. Determine the timezone and meaning of the signed time from authoritative documentation and authorized receipts. The current demo parser assumes UTC−06:00 and uses a synthetic profile. [Banxico FAQ](https://www.banxico.org.mx/footer-es/preguntas-frecuentes-dudas-ba.html) · [Existing demo parser](../adapters/trustless-work/src/cep.rs) |

## What public real CEPs establish

We checked 14 distinct real CEP XML documents locally. They are Banxico portal responses from 2024, recorded in the test cassettes of the MIT-licensed [cuenca-mx/cep-python](https://github.com/cuenca-mx/cep-python) library. The documents contain personal data, so they stay outside the repository and only result codes, counts and field positions were printed.

| Question | Finding |
|---|---|
| **Signed bytes** | `cadenaCDA` with the trailing `sello` value removed, encoded in UTF-8. The result starts and ends with `||` and holds 43 fields; the last is the certificate serial. |
| **Signature** | RSA-2048, PKCS#1 v1.5, SHA-512: the engine's `RS512` scheme. All 14 seals verify under one key, and changing one signed character fails. |
| **Key** | Certificate serial `00000100000100014853` in all 14. We recovered the modulus from two seals (the gcd of `s^e − EM(m)`) and confirmed it against the other 12. SPKI SHA-256: `f519ab4319c427c964bbb9ab610429e4aea0fadf8421c408f2c969fece176c17`. None of the 39 published Banxico IES certificates contains this key. All 14 payments went to one receiving institution (`723`), so the sample cannot show whether the key belongs to that institution or to Banxico. |
| **Field positions** | 1 operation date (`ddmmyyyy`, the XML's `FechaOperacion`), 2 the calendar date of the payment (they differ in 1 of 14: a Thursday payment made between 18:00 and 19:00 has a Friday operation date; the on-chain parser reads field 2), 3 time (`HHMMSS`), 4 SPEI code, 5 sending bank, 6 payer name, 8 payer account, 9 payer tax ID, 10 receiving bank, 11 payee name, 13 payee account, 14 payee tax ID, 15 concept, 16 VAT, 17 amount, 42 serial. This matches the indexes the on-chain parser reads. |
| **Not signed** | `claveRastreo` (tracking key) and both `TipoCuenta` attributes appear only in the XML. Do not bind an order to the tracking key. |
| **Missing accounts** | The payer account is `NA` in 4 of 14 (2 of 4 from HSBC, 2 of 3 from MIFEL) and the payee account in 2 of 14. It depends on the payment, not only the bank. Such a receipt cannot match a payer commitment, and one without a payee CLABE cannot satisfy the bank scope check. |
| **Amount format** | The amount drops a trailing zero in the cents: 2 of 14 have one decimal digit, and no two-digit sample ends in `0`. The deployed V1 parser requires exactly two decimals and would reject those receipts. A whole-peso amount was not in the sample. |

With the profile in the next section, the local tool returns `SIGNATURE_MATCH_PROFILE` for 12 of the 14 documents and `CERTIFICATE_SCOPE_MISMATCH` for the 2 without a payee CLABE. Changing the displayed amount makes all 14 fail with `FINANCIAL_FIELDS_MISMATCH`.

Still open: the leaf certificate, its holder, validity and revocation; paired outcomes from the official validator; the rendering of a whole-peso amount; the time zone of the signed dates and time; and documents from other receiving institutions.

## Run locally

Use Python 3 and OpenSSL on the local path. Keep authorized financial files in a private directory outside the repository.

```powershell
py -3 -B -m unittest discover -s tools -p test_cep_local.py -v
py -3 -B tools/cep_local.py inspect C:/private/cep.xml
py -3 -B tools/cep_local.py verify C:/private/cep.xml --certificate C:/private/issuer.cer --profile C:/private/cep-profile.json
py -3 -B tools/cep_local.py verify C:/private/cep.xml --public-key C:/private/issuer-key.pem --profile C:/private/cep-profile-v3.json
```

On systems with a regular Python installation, substitute `python3` for `py -3`. `inspect` reports whether the XML can be read and whether the candidate fields are present. It does not print field values. The parser rejects DTDs and bounds document size and depth. It never retrieves a schema, key, or resource referenced by an XML input.

The profile is local JSON. Version 2 has exactly these keys:

| Key | Meaning |
|---|---|
| `version`, `kind` | Integer `2` and either `synthetic` or `candidate`. |
| `root` | Exact qualified root name in `{namespace}local-name` notation, or an unqualified name for a document without a namespace. |
| `signed_attribute`, `seal_attribute`, `serial_attribute` | Three distinct attributes on that root. The signed attribute is used as XML-decoded text encoded in UTF-8, with no application trimming, Unicode normalization, or reserialization. |
| `serial_format` | `hex` for a hexadecimal serial or `ascii-decimal` when the X.509 serial contains ASCII decimal digits that must match literally. |
| `algorithm` | One explicit choice from `rsa-pkcs1-sha256`, `rsa-pkcs1-sha512`, `rsa-pss-sha256`, and `rsa-pss-sha512`. PSS uses MGF1 with the same digest and a digest-length salt. Profiles with different parameters require separate evidence and support. |
| `certificate_sha256` | Lowercase SHA-256 fingerprint of the DER-encoded leaf certificate, obtained independently of the XML. |
| `beneficiary_bank_code` | Three decimal digits for the certificate's independently configured bank scope. The tool compares this with the prefix of the signed beneficiary CLABE. |
| `field_count`, `display` | Exact field count for the supported `||…\|…||` signed format. Each display binding specifies a zero-based signed field `index`, an XML `path` of exact qualified child names from the root, and an `attribute`. Bindings for `payer_account`, `payee_account`, `amount`, `concept`, `payment_date`, and `payment_time` are required. `reference_number`, `tracking_key`, and `currency` can be bound when the profile includes them. |

Version 3 has `version` `3`, replaces `certificate_sha256` with `key` and adds `signed_text`, `serial_index` and `unbound`:

| Key | Meaning |
|---|---|
| `key` | `{"source": "certificate", "sha256": …}` pins a certificate as in version 2. `{"source": "public-key", "sha256": …, "serial": …}` pins the SHA-256 of a bare public key's DER SubjectPublicKeyInfo and the serial the XML must declare, in the profile's serial format. It requires `serial_index`, so the serial is also checked inside the signed bytes. Pass the key with `--public-key`. A bare key has no validity interval, so `--at` is refused. |
| `signed_text` | `attribute` signs the whole signed attribute. `attribute-before-seal` requires the signed attribute to end with the seal value and verifies everything before it, as real CEPs do. |
| `serial_index` | `null`, or the signed field that must equal the declared serial exactly. |
| `unbound` | Up to 32 `{"path", "attribute"}` entries that may be present or absent in the XML and are never compared, shown or trusted. Bound attributes must be present. A version 3 result also reports `key_source` and the number of unbound entries. |
| `display` | Any lowercase names, with the six required ones. Each binding adds `format`: `exact`, `iso-date` (XML `yyyy-mm-dd` for a signed `ddmmyyyy`) or `colon-time` (XML `HH:MM:SS` for a signed `HHMMSS`). |

The verifier accepts a local PEM or DER certificate, checks the pin and serial, checks the certificate interval, and verifies the seal with OpenSSL. The default certificate check time is the current UTC time. For historical evidence, use `--at` only with an independently justified UTC time. The harness passes signed bytes to OpenSSL in memory. Its temporary files contain the public key and detached seal and are removed on exit. Its JSON output contains only result codes, the profile class and, for version 3, the key source and the unbound entry count.

The profile accepts only its declared elements and attributes. Duplicate children, namespace substitutions, extra attributes not listed as bound or unbound, and display values different from their signed fields are rejected. The comparisons are exact after XML decoding. For an example profile and synthetic records, see the [offline tests](../tools/test_cep_local.py).

`SIGNATURE_MATCH_PROFILE` confirms signature, certificate or key pin and configured scope, and matching display fields for this local profile. `official_cep_validated` remains `false`. Before approving an official CEP profile, corroborate the XSD or equivalent format specification, exact byte encoding and signature parameters, leaf certificate authority and revocation policy, and the semantics of the payment fields inside the signed string. Confirm paired outcomes against the official validator through an authorized holder. A successful local check does not establish certificate authority, settlement, or a match to a PoW order.
