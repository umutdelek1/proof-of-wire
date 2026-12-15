# Proof of Wire Escrow: crypto for a bank transfer, proven by the bank's own signature

**Two rails, one contract.** Each order picks the payment rail it will be paid on:

- `RAIL_SPEI`: Mexico. The Banxico-signed receipt (CEP) is checked with RS512 through PoW Engine (PoW Engine).
- `RAIL_FPS`: UK Faster Payments via Open Banking. The bank-signed payment response (detached JWS, PS256) is checked through the same engine.

The bank document goes on-chain only when there is a dispute.


**Problem it fixes.** In the proof-required escrow, every trade publishes the full
Banxico CEP on-chain: names, CLABEs, RFCs. It also costs about 25M CPU for the RSA
check. Here, the normal path publishes only `sha256(CEP)`.

## Flow

1. **open:** The seller locks tokens and states the pesos expected, as a commitment to their own CLABE.
2. **take:** The buyer commits to paying from their own account and posts a **20% bond**.
3. **claim:** The buyer pays by SPEI, then claims, publishing only the CEP's hash.
4. One of three things happens:

   | Outcome | What triggers it | Result |
   |---|---|---|
   | **confirm** | The seller confirms. | Instant release to the buyer. |
   | **finalize** (optimistic) | No challenge within `window` (2 h in the tests). | Anyone can release to the buyer. |
   | **challenge** | The seller posts a **2% bond** and challenges. | The buyer must `prove` within `reveal` (1 h) by revealing the CEP whose hash was claimed. The full checks run. |

5. If challenged:
   - **Valid CEP revealed:** the buyer receives the escrow, their bond and the seller's challenge bond.
   - **No valid CEP in time:** the seller receives the escrow, the buyer's bond and their own challenge bond back.

**Checks in a dispute:**

- Beneficiary is the seller.
- Payer is the buyer's own account (blocks triangulation).
- Exact amount.
- `BYB<id>` reference.
- Payment made after `take` and before the deadline.
- Bank key active, with guardian revoke.
- Valid Banxico RSA signature.

## UK rail (Open Banking, PS256)
The signed bytes are the JWS signing input `b64url(header).b64url(body)` (OB v3.1.4+ and v4).
`src/uk.rs` reads the bank's JSON by **full path** with a strict parser:

- Duplicate fields, escaped bound values, trailing bytes, bad literals, control characters and nesting beyond 10 levels are all refused.
- A payer-controlled string such as a name or a remittance note cannot stand in for a field.

| check | field (v3.1 / v4) |
|---|---|
| settled | `Data.Status` ∈ AcceptedSettlementCompleted, AcceptedCreditSettlementCompleted / ACSC, ACCC |
| amount | `Data.Initiation.InstructedAmount` = exact pence, `GBP` (fractions of a penny refused) |
| beneficiary | `Data.Initiation.CreditorAccount` "SchemeName:Identification" matches the seller's commitment |
| payer | `Data.Debtor` (GET) or `Data.Initiation.DebtorAccount` (POST); both must agree; required |
| reference | `RemittanceInformation.Reference` (v3.1) or `Structured[0].CreditorReferenceInformation.Reference` (v4) contains `BYB<id>` |
| time | `Data.StatusUpdateDateTime` (ISO 8601, any offset) between take and deadline |
| signature | engine key labelled `GB_OB`, scheme PS256; one use across all apps |

**Real-world note.** OB marks POST /domestic-payments as "Signed Request Signed Response" and GET /domestic-payments/{id} as "Signed Response". Only a licensed PISP receives these responses, so a production deployment needs a PISP partner. The partner cannot forge the bank's signature.

**Not supported:** the legacy `b64=false` form (v3.0 to v3.1.3) is refused.

## Measured

| Path | CPU |
|---|---|
| Happy path (`confirm` / `finalize`) | ≈0.36–0.38M |
| Dispute (`prove`) | ≈25.9M |

The happy path is about 70× cheaper, and no personal data appears on-chain.

## Tests (synthetic keys and accounts)

- **33 tests**, all passing:
  - SPEI (`test.rs`): 22. They cover every wrong receipt, receipt swap, windows, roles, bonds, untaken orders, engine key revocation, a wrong issuer label or scheme, one-use across apps, the key delay, and a 60-seed random-history conservation test.
  - UK (`test_uk.rs`): 8, using 31 signed vectors. The valid set covers v3, v4, pretty-printed JSON, time offsets and 5 decimals. The attack set covers pending, ACSP, rejected, EUR, short, fractional pence, other creditor, third-party payer, no payer, conflicting payers, wrong reference, reference only in a name, a charges amount trap, injection through a name, duplicate amount, escaped key, late, before take, forged, too deep, legacy unencoded, escaped reference, trailing bytes, bad literal, control character and a second structured reference. Further tests check cross-rail swaps, issuer-label and scheme confusion, one-use and an oversize document.
  - Parser unit tests (`uk.rs`): 3 (pence, ISO 8601, leap years).
- **Mutation testing:**
  - SPEI and engine wiring: 34 of 34 caught.
  - UK rail: 29 mutations, 28 caught. The survivor ("no payer named → accept") is equivalent, because an empty account never matches the payer commitment.

Run from the repo root: `cargo test --release -p pow_escrow` (vectors: `vectors/generate.sh`)

## Trade-offs (honest)

- **An offline seller can lose to a false claim.** If the seller does not watch during `window`, a false claim succeeds. The buyer's 20% bond does not cover the loss. Use a longer window, push notifications, or the proof-required mode for large trades.
- **Disputes still reveal the CEP.** That is unavoidable without zero-knowledge proofs. A seller who challenges an honest claim just to force disclosure loses their bond.
- **Remittance mode fits less well.** The sender usually cannot see the family's bank account, so proof-required mode is the better fit there.
