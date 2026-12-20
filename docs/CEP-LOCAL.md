# Local CEP compatibility checks

The local harness checks a user-selected XML against an explicit signature profile and a pinned X.509 certificate. It has no dependency on the Proof of Wire website, Stellar RPC, or a bank data service. The test suite generates synthetic receipts and a disposable certificate. No authorized real CEP test vector has been obtained.

## What the official sources establish

| Subject | Evidence and remaining question |
|---|---|
| **CEP XML and seal** | Banco de México describes XML and PDF CEPs. Its CEP material identifies a certificate serial, original string, and digital seal. The public validator accepts XML. The reviewed Banxico materials did not establish a current standalone CEP XSD, exact signed byte encoding for each active profile, or a permission-cleared real CEP fixture. [CEP portal](https://www.banxico.org.mx/cep/) · [Official validator](https://www.banxico.org.mx/cep-validador-beta/) · [Banxico FAQ](https://www.banxico.org.mx/footer-es/preguntas-frecuentes-dudas-ba.html) |
| **Related but distinct schema** | SAT's SPEI Tercero a Tercero complement describes `SPEI_Tercero`, `cadenaCDA`, `sello`, and `numeroCertificado`. It is a CFDI complement. Use it as a lead for field names and test intake, without treating it as a versioned schema for Banxico's current standalone CEP portal. XML canonicalization of the full document is a separate operation from extracting and verifying a signed original string. [SAT schema documentation](https://wwwmatnp.sat.gob.mx/cs/Satellite?blobcol=urldata&blobkey=id&blobtable=MungoBlobs&blobwhere=1705376733464&ssbinary=true) |
| **Certificates and algorithms** | Banxico publishes IES authority certificates and describes certificate lookup and export in WebSecBM. Its security manual describes RSA-PSS with SHA-256 or SHA-512 in its robust suite and a separate PKCS#1 v1.5 legacy suite. Those descriptions do not identify the profile or leaf certificate for a particular CEP. Preserve the source, certificate serial, authorization evidence, and applicable status for each real profile. [IES certificate list](https://www.banxico.org.mx/servicios/certificados-ies-firma-electr.html) · [WebSecBM manual](https://www.banxico.org.mx/servicios/d/%7B8DCA7432-6547-A806-BCBF-9E686BED35CC%7D.pdf) |
| **Payment identifiers and time** | *Concepto del pago* is entered by the sender as descriptive text. *Referencia numérica* is a separate identifier of up to seven digits. *Clave de rastreo* is supplied by the bank. Verify that the intended concept arrives in the signed data for each supported institution and channel. Determine the timezone and meaning of the signed time from authoritative documentation and authorized receipts. The current demo parser assumes UTC−06:00 and uses a synthetic profile. [Banxico FAQ](https://www.banxico.org.mx/footer-es/preguntas-frecuentes-dudas-ba.html) · [Existing demo parser](../adapters/trustless-work/src/cep.rs) |

## Run locally

Use Python 3 and OpenSSL on the local path. Keep authorized financial files in a private directory outside the repository.

```powershell
py -3 -B -m unittest discover -s tools -p test_cep_local.py -v
py -3 -B tools/cep_local.py inspect C:/private/cep.xml
py -3 -B tools/cep_local.py verify C:/private/cep.xml --certificate C:/private/issuer.cer --profile C:/private/cep-profile.json
```

On systems with a regular Python installation, substitute `python3` for `py -3`. `inspect` reports whether the XML can be read and whether the candidate fields are present. It does not print field values. The parser rejects DTDs and bounds document size and depth. It never retrieves a schema, key, or resource referenced by an XML input.

The profile is local JSON with exactly these keys:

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

The verifier accepts a local PEM or DER certificate, checks the pin and serial, checks the certificate interval, and verifies the seal with OpenSSL. The default certificate check time is the current UTC time. For historical evidence, use `--at` only with an independently justified UTC time. The harness passes signed bytes to OpenSSL in memory. Its temporary files contain the public key and detached seal and are removed on exit. Its JSON output contains only result codes and the profile class.

The profile accepts only its declared elements and attributes. Duplicate children, namespace substitutions, unsigned extra attributes, and display values different from their signed fields are rejected. The comparisons are exact after XML decoding. For an example profile and synthetic records, see the [offline tests](../tools/test_cep_local.py).

`SIGNATURE_MATCH_PROFILE` confirms signature, certificate pin and configured scope, and matching display fields for this local profile. `official_cep_validated` remains `false`. Before approving an official CEP profile, corroborate the XSD or equivalent format specification, exact byte encoding and signature parameters, leaf certificate authority and revocation policy, and the semantics of the payment fields inside the signed string. Confirm paired outcomes against the official validator through an authorized holder. A successful local check does not establish certificate authority, settlement, or a match to a PoW order.
