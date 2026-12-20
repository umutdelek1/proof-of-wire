# PoW Engine: one Soroban contract that checks the signatures on real-world financial documents

Governments and payment rails already sign the documents that prove money moved or a sale
happened. This contract verifies those signatures on-chain, so it needs no oracle and no
off-chain attester. Apps built on it (PoW Escrow, PoW Mint, an invoice registry) parse
the fields they care about; the engine answers only one question:

> Were these exact bytes signed by registered issuer key K?

| scheme | real-world signer | check | CPU (Soroban metering) |
|---|---|---|---|
| 0 RS512 | Mexico, SPEI receipt (CEP), signed by the receiving bank | RSA-2048 PKCS#1 v1.5 + SHA-512 in WASM | 25.4M |
| 1 RS256 | India, IRP e-invoice JWT (also DKIM, CFDI) | RSA-2048 PKCS#1 v1.5 | 25.4M |
| 2 PS256 | UK Open Banking `x-jws-signature` (FAPI) | RSA-2048 PSS, MGF1-SHA-256, salt 32 | 25.7M |
| 3 ES256K | Saudi ZATCA-style e-invoice stamp | native `secp256k1_recover` | 2.4M (rid 0), about 4.7M (rid 1) |
| 4 ES256 | P-256 JWS (FAPI / Open Finance profiles) | native `secp256r1_verify` | 3.1M |

The transaction limit is 400M CPU on testnet (Stellar Lab, 16 December 2026), so even the RSA schemes leave room for the app's own logic.

Issuer labels are set by the admin. Banco de México publishes the SPEI receipt and the receiving institution
signs it. A SPEI key also needs a scope for the institution that holds the beneficiary's CLABE.

## API
- `propose_key(scheme, issuer, material, r2) -> key_id`
  - Admin only.
  - `key_id = sha256(scheme_be32 || material)`. The id is derived, not chosen, and the same
    modulus registered under two paddings gets two different ids.
  - A key becomes usable only after `key_delay`.
  - RSA keys require an odd 2048-bit modulus and the matching Montgomery parameter. EC keys
    require a valid uncompressed public point on the curve for the selected scheme.
  - Deploy this version of the engine with its companion RSA verifier so registration can call
    `check_rsa_key`.
  - An activation timestamp that cannot represent the configured delay returns `InvalidParams`.
  - A live key cannot be re-proposed (`KeyExists`), so its label and activation time are fixed; revoke first.
  - Publishes `key_proposed`. The delay protects nobody unless somebody watches for that event and
    compares the key with the bank's certificate.
- `propose_spei_key(issuer, material, r2, scope) -> key_id`: admin-only registration of an RS512 key
  scoped to one CLABE institution code. The registry operator validates the certificate and the institution's
  code off-chain before proposing the corresponding public key, `valid_from` and `valid_until`.
  `spei_key_proposed` records the scope. `spei_scope(key_id)` reads the current scope.
  The key becomes usable at the later of its certificate start and the end of the proposal delay. A scoped key
  expires at `valid_until`, measured at verification. Schedule rotations with overlapping validity to cover
  open proof windows. Revocation takes effect immediately and may make an unsubmitted receipt unusable.
- `revoke_key(by, key_id)`: admin or guardian, and the caller must sign. Publishes `key_revoked`.
- `set_roles(admin, guardian)`: the present admin **and** guardian must both sign, so one stolen key cannot take over.
- `config()`: admin, guardian, verifier and key delay, for anyone to check.
- `keep_alive()`: anyone extends the **instance and WASM code** TTL of the engine and the verifier.
- `keep_key_alive(key_id)`: anyone renews a registered bank key's persistent entry once its
  remaining TTL is at most half the network maximum. An unknown or revoked key returns `UnknownKey`.
  Submit these calls as transactions (with stellar-cli, use `--send=yes`).
- `verify(key_id, signed, sig) -> Proof { doc_hash, key_id, issuer, scheme }`: read-only.
- `consume(app, key_id, signed, sig) -> Proof`
  - The app must sign.
  - Successful consumption also renews the signing key when its remaining TTL reaches the renewal threshold.
  - It marks `doc_hash = sha256(signed)` as used **by that app**. Another app's mark has no
    effect, so nobody can use up a document before its rightful app does.
  - It does not bind the payment to the app. Two apps could each accept the same document, so
    each app must check that the payment names it. PoW Escrow and PoW Mint do so with
    [`contracts/reference`](../reference).
  - A hash names bytes, not a payment: a bank may sign two documents about one payment.
- `used(app, doc_hash)`, `key(key_id)`.
- `verify_spei` and `consume_spei` enforce the active key's scope against the beneficiary CLABE in the
  original signed CEP. `consume_spei` uses the same per-app used set as `consume`.
- After the key becomes active, compare verification of a genuine sample against the rail's official validator.

## How each scheme is checked
- **UK.** The signed bytes are the JWS signing input. From v3.1.4 on that is
  `b64url(header) . b64url(body)`. For v3.0 to v3.1.3 (`b64=false`) it is
  `b64url(header) . body`. Either way the engine takes the bytes and hashes them itself.
- **ECDSA.** The engine rejects zero or out-of-range `r` and `s` before calling the host.
  `(r, s)` and `(r, n - s)` are both valid signatures. The host accepts only
  low-S, and real issuers can emit either form, so the engine normalizes. The nullifier is
  on the document, not on the signature, so the two forms cannot be used twice.
- **Host verification errors.** An invalid in-range P-256 signature or an unrecoverable
  secp256k1 point can still fail the invocation at the host.

## Evidence
- `cargo test -p pow_engine`: 26 tests covering the registry, signature schemes and SPEI institution and validity checks.
  - Covers all five schemes, tampering, the key delay, and revocation.
  - Shows that scheme confusion is impossible and that a document can be consumed only once
    per app, and never in another app's name.
  - Covers auth, which is checked with `MockAuth`, not `mock_all_auths`.
  - Covers role changes, public key events, instance and key rent, and scalar bounds.
  - Covers high-S signatures, recovery id 1, s just below n/2, and malformed or oversize input.
- **Mutation testing.** 25 hand-written mutations of `lib.rs`; all 25 are caught.
- **The RSA verifier (`verifier/cepverify256.c` / `.wasm`)** was checked against Google's Wycheproof
  vectors (C2SP/wycheproof) inside the Soroban host:
  - PSS-2048-SHA256-MGF1-32: 108 vectors.
  - PKCS#1 v1.5 2048 SHA-256: 256 vectors.
  - PKCS#1 v1.5 2048 SHA-512: 257 vectors.
  - Result: all 621 pass, along with 13 targeted cases.
  - 15 mutations of the PSS code: 14 caught. The one survivor (the digest-length guard) is
    equivalent, because Soroban gives every call fresh linear memory and callers always pass
    a 32-byte hash.

## Honest limits
- The UK and Saudi vectors are synthetic, made with real algorithms and fake keys. The Mexico
  vector is a synthetic CEP. India uses a real public NIC test JWT.
- Getting a signed UK payment response requires a licensed PISP partner. Real ZATCA
  stamping uses certificates issued by ZATCA, and on-chain certificate-chain checks are not
  implemented: the admin registers the leaf or issuer key, behind the delay and the guardian.
- Only exactly 2048-bit RSA keys with e = 65537 are accepted.
