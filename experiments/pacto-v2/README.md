# PoW and Pacto compatibility canary

This lab uses the PoW adapter and synthetic documents on a local Soroban host and in a separate V2 testnet canary. The reservation policy remains an executable model. The Pacto application has not been changed. Real CEP checks stay offline, and the V2 code has not received an independent security audit.

## Funded V2 experiment

The experimental adapter also supports a separate funded ABI. In `fund_and_activate` the economic seller signs to fund the exact amount using the pinned Trustless Work contract and enables its resolver payout in the same transaction. Its first and only milestone commits to `funded_terms_hash`. The adapter is platform, approver, release signer and resolver. The seller is service provider and the buyer is receiver. The adapter exposes no platform update path.

On this upstream version the resolver cannot open a dispute. Activation opens the upstream resolver path under the seller's signature while both the funding and escrow terms are still intact. In the PoW view this is an open order. Pacto's standard trade view must exclude PoW items, as the upstream dispute flag here means resolver payout is enabled. No participant needs to come back to start a refund after the deadline.

`ready_funded` matches both account commitments computed locally, checks the payment window and token authorization, and returns the reference, token, committed net and current escrow balance. The Pacto view checks classic trustline headroom on that full payout balance, including surplus and the recipient's buying liabilities. These are observations at a point in time. `prove` and `record_proof` require the buyer's authorization to disclose the bank record. `expire` after the proof deadline and `retry_payout` are permissionless. The maximum activation-to-proof window is 30 days; the proof cutoff itself is inclusive.

| Decision | Who can authorize it | Delivery |
| --- | --- | --- |
| Seller confirmed | Seller, confirm-or-prove mode, from payment start while open | Buyer receives the net amount |
| Proof accepted | Buyer, within the proof window and with a scoped CEP that matches the order | Buyer receives the net amount |
| Refund awarded | Anyone, strictly after the proof cutoff with the order still open | Seller receives the net amount |

This experimental adapter collects no buyer or challenge bond. Every new funded order requires a seller-authorized deposit in its own escrow. The reservation caps and optional bond continue to be modeled separately in the lab. The adapter records the decision before attempting transfer. A clawback, missing headroom or deauthorization can leave delivery pending. A later top-up or authorization change allows retry without changing the recipient or rechecking an already accepted receipt. The award stores the bank key ID and document hash. A revocation blocks later proof admissions and leaves existing awards enforceable. The fixed upstream resolver allocates the full escrow balance, so any surplus goes to the award recipient after the upstream fee. Ready's committed net is the floor at the funded amount.

`settlement` supplies the actual amount received and ledger after success. `keep_funded_alive` extends live adapter records for an order; archived records may need restoration. The shared testnet adapter record has the earlier ABI. The funded V2 canary uses separate accounts, adapter, escrow and synthetic token. Integration with Pacto's own application and an independent audit remain release gates.

### V2 testnet evidence

The [recorded canary](testnet-canary.json) funded 300 synthetic USDC, added a surplus of 1, and accepted the buyer's synthetic receipt. A trustline capped at 299.10 blocked delivery. After its limit was increased, an unrelated wallet delivered 300.097 to the buyer. A second retry returned `Closed`. The refusal cases were observed in simulation, with no failed payment transaction submitted.

- [Seller funding and activation](https://stellar.expert/explorer/testnet/tx/221aeaadc84fb2c01a089f43922cfe372be5177c6ce56a3ee898d783097c97d1)
- [Buyer records proof](https://stellar.expert/explorer/testnet/tx/51be74b85e826a92e0ac6afe9b03a625462efbe50cc47459bb1b19e30aaf0f78)
- [Unrelated wallet retries delivery](https://stellar.expert/explorer/testnet/tx/e48360d30aaa07d311ca73849bc86094de94b76351f6b9ee87499fd198fb9230)

To repeat, install the `deploy/` Node dependencies, build `pow_trustless_work` with Stellar CLI 30.1.0, and set `TW_WASM` and `TW_COMMIT` as below. Set `POW_ADAPTER_TEST_WASM` if the adapter was built outside the default target directory. The optional `STELLAR_BIN` points at the CLI executable. Use a new path for the report. If the run stops early, the `.progress.jsonl` companion retains public contract addresses and hashes of signed RPC transactions. A `submitted` entry indicates RPC acknowledgement. Check the hash on-chain if the last entry is `signed-for-submission`. Stellar CLI setup steps do not record individual transaction hashes in this file.

```bash
node adapters/trustless-work/testnet.mjs --v2-report /tmp/pow-v2-canary.json
```

## Pinned upstream

| Item | Value |
|---|---|
| Trustless Work source | [`ec4182547a0258d4f81694fa596ab90c11a06bd0`](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0), `stellar contract build --package escrow` |
| Local `escrow.wasm` SHA-256 | `934f014cd1f85ac1aabf165e57991c5527da5a8542eef8cbf7d2e9ba30f92f2e` |
| Pacto source read for the audit | [`6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7`](https://github.com/PACTO-LAT/pacto-p2p/tree/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7) |

The WASM hash was produced on Windows with the toolchain the build selected. A CI build must reproduce it before it is treated as the allowed code hash of a production adapter.

## Authority matrix

| Trustless Work role | PoW trade holder | What it can do in the canary |
|---|---|---|
| `service_provider` | Economic seller | Funds the escrow with its own signature against the exact escrow snapshot. Opens a dispute. Satisfies the V1 adapter's `ready` check. |
| `receiver` | Economic buyer | Receives the payout. Opens a dispute. |
| `approver`, `release_signer`, `dispute_resolver` | PoW adapter contract | Releases on seller `confirm` or an accepted proof. Resolves a dispute on a disputed proof or `expire`. No wallet holds these roles. |
| `platform` | Controller contract with no authorization route | Cannot add a milestone after funding. The single milestone stays the only release condition. |
| Trustless Work fee receiver | Upstream | Receives the 30 bps fee. Cannot open a dispute. |

| Adapter call | Who | Window |
|---|---|---|
| `confirm` | Seller signature | Any time before a decision. It only gives up the seller's own tokens. The V2 model and view start it at `pay_from`. |
| `prove`, `record_proof` | Anyone holding the bank document | Until `prove_by` |
| `retry_payout` | Anyone | After an accepted proof, including after `prove_by` |
| `expire` | Anyone, no signature | After `prove_by`, only on a disputed escrow with no accepted proof |

The canary covers five endings on the pinned WASM: seller confirmation, proof while the seller is silent, a dispute opened by each party and settled by proof, and an offline buyer. In the last one, the seller disputes and an unsigned `expire` after the cutoff refunds the seller. The refund goes through `resolve_dispute`, so the seller receives the principal minus the 30 bps Trustless Work fee. The V2 payout matrix must show that cost.

## Roles and funding

- The economic seller signs funding against the agreed Trustless Work escrow snapshot. In this canary the seller is also `service_provider`, satisfying the existing adapter's `ready` check without giving the seller the platform role. The buyer stays the receiver. A PoW trade in Pacto would use explicit economic participants for UI and wallet checks, independently of its standard Pacto role mapping.
- A platform controller with no update route locks the single milestone. The adapter holds approver, release signer and dispute resolver. Both seller and buyer can open a dispute through their own upstream roles. The adapter settles against the pinned V1 terms. The local canary covers a seller confirmation, proof despite seller silence, and each party opening a dispute.
- Before integrating the V2 digest, a production adapter needs a seller-authorized funding/activation record for the exact terms and asset. An arbitrary transfer into a Trustless Work escrow must not activate a PoW trade. Initialization, funding identity, fee recipient, sole milestone and allowed WASM hash need to be bound at activation. The V1 adapter does not enforce that new activation record.

## Pacto paths that assume `serviceProvider = buyer`

Pacto maps `approver = releaseSigner = seller`, `serviceProvider = receiver = buyer` and `disputeResolver = platform` ([`use-trades.ts:130`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L130)). With the PoW mapping above, each of the following paths gives the wrong answer for a PoW trade. A Pacto integration should store a trade kind and the economic buyer and seller, and branch every row on that kind. Standard Pacto trades keep their current code.

| Pacto path | Effect on a PoW trade | Required change |
|---|---|---|
| `getEscrowRole` ([`escrow-utils.ts:29`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/lib/escrow-utils.ts#L29)) | The seller is classified as the buyer and the buyer gets no role. | Read the stored economic participants. |
| `canReportPayment`, `reportPayment` ([`escrow-utils.ts:45`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/lib/escrow-utils.ts#L45), [`use-trades.ts:215`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L215)) | Marking the milestone needs the seller's signature, so the buyer cannot report. | Replace with the buyer's proof submission to the adapter. Hide milestone status changes. |
| Funding guard ([`use-escrows.ts:800`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-escrows.ts#L800)) | Requires the wallet to equal `releaseSigner`, which is the adapter. The seller cannot fund. | Require the economic seller, who is `serviceProvider`. |
| Funding trustline check ([`use-trades.ts:285`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L285)) | Checks a classic trustline on the adapter contract. Horizon has no account for a contract address, so funding stops with a seller trustline error. The same happens for a contract wallet as buyer or seller. | Check the economic seller and buyer. The adapter's `ready` result is the authoritative pre-payment check. |
| Release ([`use-trades.ts:404`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L404), [`use-escrows.ts:915`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-escrows.ts#L915)) | No wallet can sign as the adapter. | Hide. Release happens inside the adapter's `confirm` or proof call. |
| `confirmPayment` ([`use-trades.ts:454`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L454)) | Calls `approve_milestone` as the adapter and waits for `pendingApproval`, which no PoW step sets. | Call the adapter's `confirm` with the seller's signature. |
| Dispute guard ([`use-escrows.ts:857`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-escrows.ts#L857)) | Accepts `releaseSigner` or `serviceProvider`. The seller passes, the buyer is refused although the escrow accepts the buyer's dispute. | Accept the economic buyer and seller. |
| Role-indexed lists ([`use-pending-actions.ts:12`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-pending-actions.ts#L12), [`dashboard/page.tsx:38`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/app/dashboard/page.tsx#L38), [`orders/page.tsx:65`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/app/dashboard/orders/page.tsx#L65)) | The seller's PoW trades appear in the buying list. The buyer's PoW trades appear in neither list. | Query PoW trades by `serviceProvider` for sellers and `receiver` for buyers, and exclude them from the standard queries. |
| Labels ([`dashboard/page.tsx:198`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/app/dashboard/page.tsx#L198), [`EscrowCard.tsx:66`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/components/escrow/EscrowCard.tsx#L66), [`EscrowDetailsModal.tsx:172`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/components/escrow/EscrowDetailsModal.tsx#L172), [`orders/page.tsx:275`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/app/dashboard/orders/page.tsx#L275)) | Counterparty and seller labels are swapped or show the adapter. | Read the stored economic participants. |
| Orphaned escrow recovery ([`trades.ts:158`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/lib/services/trades.ts#L158)) | Looks up the seller as the buyer and the adapter as the seller, then skips the trade with a warning. | Recover PoW trades from the stored activation record. |
| Admin dispute screens ([`DisputeResolutionModal.tsx:42`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/components/admin/DisputeResolutionModal.tsx#L42), [`DisputeManagement.tsx:73`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/components/admin/DisputeManagement.tsx#L73), [`use-disputed-escrows.ts:32`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-disputed-escrows.ts#L32)) | The resolver query uses the platform address, so PoW disputes do not appear. If one were shown, buyer and seller would be swapped. | Leave PoW disputes out of the admin queue. The adapter settles them by proof or `expire`. |
| Escrow creation ([`use-trades.ts:130`](https://github.com/PACTO-LAT/pacto-p2p/blob/6d8aad016684060c7e2b9e30eaeb7a96ea5bcab7/apps/web/hooks/use-trades.ts#L130)) | Always creates the standard mapping, which the adapter rejects with `SellerHasNoRole` when the platform role is frozen. | A separate PoW creation path with the adapter roles, one milestone, zero platform fee and the frozen platform controller. |

[`trade.ts`](trade.ts) is the view model for those rows. It refuses an escrow whose roles differ from the PoW mapping, derives buyer and seller from the stored terms, and never treats the adapter as a participant. [`trade.test.ts`](trade.test.ts) checks the funding, confirmation, proof, dispute, refund and retry actions for each participant at the window boundaries.

## Byte format

Encode `proof-of-wire:tw-terms` in ASCII, followed by one NUL byte and the unsigned two-byte version `0002`. The remaining fields appear in this order with no variable-length entries:

| Fields | Encoding |
|---|---|
| Network ID, adapter, escrow, token, platform | Five 32-byte values. The network ID is Stellar's SHA-256 of the network passphrase. The other four are decoded contract IDs. |
| Seller, buyer, fee recipient | Three 33-byte values. The first byte is `0` for a classic account or `1` for a contract, followed by its 32-byte ID. |
| Payee commitment, payer commitment | Two 32-byte values. |
| Fiat currency | Three ASCII bytes, `MXN`. |
| Gross, net, fiat amount in minor units | Three unsigned 64-bit integers. |
| Fee rate | Unsigned 16-bit basis points. |
| Accept-by, pay-from, pay-by, prove-by | Four unsigned 64-bit Unix timestamps in seconds. |
| Proof policy, settlement mode | Unsigned 32-bit policy identifier and unsigned 8-bit mode. The canary model uses mode 1 for confirm-or-prove and 2 for proof-required. |

All integers are big-endian. SHA-256 covers the 414 bytes including the domain and version. The shared synthetic vector records the bytes on its first line and the digest on its second line. Rust and TypeScript compare both lines and change each field independently. The codec alone does not authorize a trade. Activation must validate identities, timing, amounts, and the selected policy. The first policy fixes platform fee at zero and derives net from the pinned rounding rule for a 30 bps Trustless Work fee.

## Reservation and payout model

Returning the buyer bond prevents an automatic penalty when a legitimate bank document arrives late. Its deterrent is limited to the buyer's temporary capital cost. The model instead caps active reservations and total committed principal per seller and allows one outstanding reservation per buyer/seller pair. Apply these limits atomically and require an expiring seller-authorized quote before a new reservation. The bond and the settlement mode are fixed when the reservation is made, so the settling call cannot change them: a proof-required order never settles from a seller confirmation. The principal in the model is the net amount after the 30 bps Trustless Work fee (`Terms.net`), so a payout never exceeds what the escrow can release. `SellerBook` does not model `pay_by`: the host or engine checks the receipt's payment time against it before submitting a proof. The model does not implement ledger storage or wallet identity.

`SellerBook` exercises these cases:

| Case | Result |
|---|---|
| Several wallets reserve from one seller | Each wallet counts against the seller's shared count and principal caps. A second reservation from the same wallet is refused. |
| A buyer reserves and never activates | Only that reservation lapses after `accept_by`. Its capacity returns to the seller. |
| The buyer is offline after activation | The seller's principal stays locked until someone submits the timeout after `prove_by`. Anyone may submit it, but nothing releases it automatically. The locked total never exceeds the seller's own cap. |
| The seller is offline | A valid proof settles the order up to and including `prove_by`. |
| A decision already happened | A later proof, timeout or confirmation returns nothing, and the order ID cannot be reserved again. |

Hybrid confirm-or-prove is the main V2 experience. The buyer always has the proof path if the seller stays silent. Proof-required mode only accepts a valid proof. At the cutoff, a timely proof produces the buyer's principal plus returned bond. After the cutoff the timeout awards the seller their principal and returns the bond to the buyer. A seller may still confirm a late bank transfer before any decision, because it only gives up the seller's own tokens. This is the recovery path for an honest buyer whose CEP arrives late. Once a refund has executed, a late payment needs off-chain reconciliation. The model never treats silence as evidence or reopens a terminal payout.

## Same bytes in both verifiers

[`cep_interop.py`](cep_interop.py) signs one synthetic record from `vectors/tw_cases.json` with the demo bank key, writes it as an XML file and verifies it with the local tool [`tools/cep_local.py`](../../tools/cep_local.py). The six displayed fields (payer, payee, concept, amount, date and time) must match the signed fields. It then gives the same signed bytes and signature to the Soroban engine and the adapter on the pinned WASM. The engine must return the same SHA-256 and parse the same payer, payee, concept, amount in minor units and payment time. The adapter must accept the proof and pay once on retry. Changing only the XML amount must make the local tool fail with `FINANCIAL_FIELDS_MISMATCH` while the contract still accepts the untouched signed bytes. The local intake check is therefore required before a document is submitted.

The record and key are synthetic. The time check assumes the fixed UTC-06:00 offset the parser uses today.

## Real CEP bytes

[`docs/CEP-LOCAL.md`](../../docs/CEP-LOCAL.md#what-public-real-ceps-establish) records what 14 public real CEPs establish: the signed bytes, the `RS512` scheme, the 43-field layout and the recovered issuer key. [`cep_private_check.py`](cep_private_check.py) runs such documents through the same engine and adapter parser on a local Soroban host. It derives the expected fields from the signed string, writes a temporary fixture and prints counts only; the Rust test names a failed check without its value.

| Check on the 14 documents | Result |
|---|---|
| Engine `RS512` signature with the recovered key | 14 pass. One changed byte fails in each. |
| Adapter parser: payer, payee, concept, amount, time | 14 pass, including 2 amounts with one decimal digit. |
| Engine bank scope (`723`) | 12 pass. The 2 without a payee CLABE are refused. |
| Same run with the V1 two-decimal amount rule | Fails on the amount. |

Real bank receipts drop a trailing zero in the cents (`1234.5`), so this adapter parser accepts one or two decimal digits. The deployed V1 escrow and mint keep their two-decimal rule (`parse_minor`, `parse_centavos`) and would refuse those receipts. The issuer key comes from the signatures, not from a certificate: its holder, validity, revocation and the official validator outcome remain open, as do whole-peso amounts and other receiving institutions. Nothing here makes the real-funds pilot ready.

## Delivery evidence after RPC retention

The V1 receipt reads the referenced transaction from Stellar RPC, which keeps transaction history only for the retention window its operator configures. After that, the receipt marks delivery unverified and links the transaction on Stellar Expert. The escrow decision itself stays readable from contract state while the order's storage entry is live.

| Horizon | Change | Trust |
|---|---|---|
| Now (on `main`) | Stellar RPC first, then the Stellar Expert archive with the envelope hash checked against the transaction ID. If neither has it: unverified, a history-unavailable note and an Explorer link | The reader trusts the archive's copy of the result and events, bound to the signed transaction. |
| Without contract changes | Read the same transaction from a full-history source: an RPC with a longer retention window, or ledger metadata exported with Galexie. Run the existing `delivered` check unchanged on its events. | The receipt names the source. The check stays deterministic. |
| V2 contract | Record a delivery entry per order when the transfer succeeds: decision, recipient, token, amount and ledger. A failed transfer leaves the entry pending. Extend its TTL at write time. The Trustless Work adapter does this now in `settlement(escrow)`, measuring the recipient's balance change; it is not deployed. PoW Escrow needs the same entry in a new version. | The receipt reads contract state and needs no transaction history. |

The V2 entry replaces the transfer matching for new orders only. V1 receipts keep the history-based check.

## Reproduce

From this directory, run the independent codec, view-model and policy tests:

```powershell
node --experimental-strip-types --test terms.test.ts trade.test.ts
node --test ../../adapters/trustless-work/testnet-progress.test.mjs
cargo test --locked
```

Build upstream Trustless Work at [`ec4182547a0258d4f81694fa596ab90c11a06bd0`](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0) with `stellar contract build --package escrow`. In the PoW repository root set `TW_WASM` to the absolute path of the resulting `escrow.wasm`, then run:

```powershell
cargo test --locked --release -p pow_trustless_work -- --include-ignored --skip synthetic_cep_interop --skip private_real_cep_bytes
py -3 -I -B experiments/pacto-v2/cep_interop.py
```

The first command runs 34 adapter tests: the 31 regular tests and the three Pacto canaries. The second needs `openssl` on `PATH` and runs the cross-verifier test. The canary requires upstream WASM and refuses to substitute the stand-in. It checks seller funding, mismatched terms, unauthorized funding, a frozen milestone set, the five endings above, and that the unchanged Pacto mappings fail readiness when the platform role is frozen: buyer as service provider gives `SellerHasNoRole`, and the standard roles (seller approves and releases, platform resolves disputes) give `RolesNotOurs`.

## CEP and ZK boundary

The next privacy measurement depends on an authorized CEP profile with known signed bytes, signature algorithm and bank scope. BOLT supplies a technical comparison in Noir for PS256 Open Banking payloads, with a service for certificate and OCSP processing. Its product path initiates bank payments and consumes the resulting records. The PoW experiment starts from user-obtained SPEI CEPs and binds a payment to a particular escrow outcome and token delivery on Stellar. The shared idea of bank-signed payment evidence already exists. [BOLT technical design](https://hackmd.io/TFXQ5VeNRVWy38JNUOA_Ww) · [Noir implementation](https://github.com/attested-frontiers/openbanking.nr-circuit) · [BOLT server](https://github.com/attested-frontiers/openbanking.nr-server)

A privacy spike should first bind the same accepted fields and policy digest as direct verification, then measure prover time and memory with synthetic profiles and verifier CPU, transaction bytes and fee using an existing [Soroban verifier](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier). This canary contains no CEP circuit or measured private-proof cost.
