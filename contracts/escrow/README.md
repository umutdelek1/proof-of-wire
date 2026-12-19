# Proof of Wire Escrow: crypto for a bank transfer, proven by the bank's own signature

**Two rails, one contract.** Each order picks the payment rail it will be paid on:

- `RAIL_SPEI`: Mexico. The receipt (CEP) signed by the receiving bank is checked with RS512 through PoW Engine.
- `RAIL_FPS`: UK Faster Payments via Open Banking. The bank-signed payment response (detached JWS, PS256) is checked through the same engine.

The bank document goes on-chain only when there is a dispute.


**Problem it fixes.** In the proof-required escrow, every trade publishes the full
CEP on-chain: names, CLABEs, RFCs. It also costs about 25M CPU for the RSA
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
   - **Valid CEP revealed:** the buyer receives the escrow, their bond and the seller's challenge bond. The same happens if the seller confirms after challenging.
   - **No valid CEP in time:** the seller receives the escrow, the buyer's bond and their own challenge bond back.

**Pending balances (pull payments):** every outgoing payout (`confirm`, `prove`, `finalize`, `refund`) uses `try_transfer`. If the recipient's account cannot receive directly (for example, it was deauthorized/frozen by the asset issuer, lacks a trustline, or hit a classic trustline limit), settlement still completes (`Released` or `Refunded`) and the unpaid amount is credited to `owed(to, token)` (emitting `owed`). Once the receiving issue is resolved, the owner calls `withdraw(to, token, amount)` (signed by `to`) to pull the full pending balance (`None`) or a partial amount (`Some(amount)`, so a classic trustline limit never traps the balance), emitting `withdrawn` (or returning `NothingOwed`, code `119`, if nothing is owed). `proven(id)` reports whether an order was released via `prove` with a bank-signed document.

**Checks in a dispute:**

- Beneficiary is the seller.
- Payer is the account the buyer declared at `take`. The contract cannot know whose account it is.
- Exact amount.
- The reference names this order, in this contract, and nothing else: `reference(id)`, for example `BYBKQXMTFABCD12`.
- Payment made after `take` and before the deadline, with 10 minutes of slack on each side. The calendar date is used, not the SPEI operation date.
- Bank key active, with guardian revoke.
- Valid RSA signature by a registered bank key.

## UK rail (Open Banking, PS256)
The signed bytes are the JWS signing input `b64url(header).b64url(body)` (OB v3.1.4+ and v4).
`src/uk.rs` reads the bank's JSON by **full path** with a strict parser:

- Repeated keys on the way to a field, escaped bound values, trailing bytes, bad literals, control characters and nesting beyond 10 levels are all refused.
- A payer-controlled string such as a name or a remittance note cannot stand in for a field.

| check | field (v3.1 / v4) |
|---|---|
| settled | `Data.Status` ∈ AcceptedSettlementCompleted, AcceptedCreditSettlementCompleted / ACSC, ACCC (ACSC is settlement on the payer's side) |
| amount | `Data.Initiation.InstructedAmount` = exact pence, `GBP` (fractions of a penny refused) |
| beneficiary | `Data.Initiation.CreditorAccount` "SchemeName:Identification" matches the seller's commitment |
| payer | `Data.Debtor` (GET) or `Data.Initiation.DebtorAccount` (POST); both must agree; required |
| reference | `RemittanceInformation.Reference` (v3.1) or `Structured[0].CreditorReferenceInformation.Reference` (v4) names this order and nothing else |
| time | `Data.StatusUpdateDateTime` (ISO 8601, any offset) between take and deadline |
| signature | engine key labelled `GB_OB`, scheme PS256 |

**Real-world note.** OB marks POST /domestic-payments as "Signed Request Signed Response" and GET /domestic-payments/{id} as "Signed Response". Only a licensed PISP receives these responses, so a production deployment needs a PISP partner. The partner cannot forge the bank's signature.

**Not supported:** the legacy `b64=false` form (v3.0 to v3.1.3) is refused.

## Measured

| Path | Local host metering (`cargo test`) | Live testnet ([`deploy/testnet.json`](../../deploy/testnet.json)) |
|---|---|---|
| Happy path (`confirm` / `finalize`) | 0.38M / 0.36M CPU (`o01`, `o02`) | 1.09M CPU (`finalize`, order 1) |
| SPEI dispute (`prove`) | 25.93M CPU (`o04`) | 28.59M CPU (order 2) |
| UK dispute (`prove`) | — | 50.45M CPU (order 4) |

On live testnet, an undisputed `finalize` uses about **26× less CPU** than a SPEI `prove` (`28.59M / 1.09M`, or **7.8×** across the full order: `32.80M` vs `4.19M`), and no personal data appears on-chain. In local Soroban unit-test metering (without full transaction overhead), the single-call ratio is about **70×** (`25.93M / 0.36–0.38M`).

## Tests (synthetic keys and accounts)

- **75 tests**, all passing: the 33 below, 25 in `attacks.rs` from the two reviews ([`SECURITY.md`](../../SECURITY.md)), 3 in `fuzz.rs`, and 14 in `edge.rs` (pull-payment `owed`/`withdraw`, partial withdrawal, SAC error-code separation at `101+`, `proven(id)`, and known limits):
  - `z01`: random orders against an independent model. Every token is accounted for after every call, and no order can get stuck. Run longer with `FUZZ=6000` (420,000 calls).
  - `z02`, `z03`: dates against a calendar, and the bank's JSON against a general parser, on random and damaged documents (`FUZZ=3000`: 3,000,000 documents).
  - SPEI (`test.rs`): 22. They cover every wrong receipt, receipt swap, windows, roles, bonds, untaken orders, engine key revocation, a wrong issuer label or scheme, another app's use of the same receipt, the key delay, and a 60-seed random-history conservation test.
  - UK (`test_uk.rs`): 8, using 31 signed vectors. The valid set covers v3, v4, pretty-printed JSON, time offsets and 5 decimals. The attack set covers pending, ACSP, rejected, EUR, short, fractional pence, other creditor, third-party payer, no payer, conflicting payers, wrong reference, reference only in a name, a charges amount trap, injection through a name, duplicate amount, escaped key, late, before take, forged, too deep, legacy unencoded, escaped reference, trailing bytes, bad literal, control character and a second structured reference. Further tests check cross-rail swaps, issuer-label and scheme confusion, one-use and an oversize document.
  - Parser unit tests (`uk.rs`): 3 (pence, ISO 8601, leap years).
- **Mutation testing** (before the review; the changed code was tested again, see the main README):
  - SPEI and engine wiring: 34 of 34 caught.
  - UK rail: 29 mutations, 28 caught. The survivor ("no payer named → accept") is equivalent, because an empty account never matches the payer commitment.

Run from the repo root: `cargo test --release -p pow_escrow` (vectors: `vectors/generate.sh`)

## Trade-offs (honest)

- **Check the account before you pay.** The order holds only a hash of the seller's account. A seller can name one account in the chat and commit to another, and then a genuine receipt proves nothing here (test l15). Simulate `pays_to(id, account, salt)` first; it must return `true`.
- **UK references are 18 characters long.** Ours fit up to order 99,999 of one contract. After that, deploy another.
- **In strict mode, prove at once.** Anyone can start the reveal clock at any moment after the window, so a buyer who waits may have to answer at night. `prove` works as soon as the order is claimed.
- **An offline seller can lose to a false claim.** If the seller does not watch during `window`, a false claim succeeds. The buyer's 20% bond does not cover the loss. Use a longer window, push notifications, or the proof-required mode for large trades.
- **Disputes still reveal the CEP.** That is unavoidable without zero-knowledge proofs. A seller who challenges an honest claim just to force disclosure loses their bond, even if they confirm before the proof lands. In strict mode silence forces the reveal and nobody posts a bond.
- **An offline buyer can lose too.** A challenged buyer who does not reveal within `reveal` loses the tokens, the bond and the payment.
- **Every step is an event** (`opened`, `taken`, `claimed`, `challenged`, `released`, `refunded`, `owed`, `withdrawn`). `claimed` carries the time by which the seller must answer.
- **Orders stay open 30 days at most**, and only Stellar assets (USDC or any other classic asset) can be escrowed, not custom token contracts.
- **Token issuer freeze/clawback is a trust assumption.** If a recipient is frozen or cannot receive directly, the payout moves to `owed(to, token)` for later `withdraw` rather than blocking settlement. However, if the asset has `AUTH_CLAWBACK_ENABLED` and the issuer claws back tokens held by the escrow contract, on-chain accounting cannot prevent the shortfall.
- **After a challenge, confirming costs the seller the 2% bond.** Buyers should claim only with their final receipt: a claim made with the wrong hash can never be proven.
- **Sellers need the 2% challenge bond at hand.** Without it they cannot dispute a false claim.
- **Buyers: write the reference and nothing else.** Sellers: release only for the exact reference, alone.
- **Use only the published contract address.** A deployer who searches long enough can build a second escrow whose references look the same (see `contracts/reference`).
- **References are 13 characters plus the order number.** The UK limit is 18, so ids beyond 99,999 need a fresh deployment on that rail.
- **Remittance mode fits less well.** The sender usually cannot see the family's bank account, so proof-required mode is the better fit there.
