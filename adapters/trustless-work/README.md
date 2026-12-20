# A bank's signature for Trustless Work escrows

[Trustless Work](https://www.trustlesswork.com) runs escrows on Stellar. Each one names an **approver**, a
**release signer** and a **dispute resolver**: somebody who looks at the work and says yes. When the work is "send me
1,500 pesos", that somebody has to look at a bank account.

This contract takes the three roles and looks at the bank's signature instead. Their escrow holds the money and pays it
out, with their code unchanged. [PoW Engine](../../contracts/engine) checks who signed.

```mermaid
sequenceDiagram
  actor S as Seller
  actor B as Buyer
  participant T as Trustless Work escrow
  participant A as This adapter
  participant E as PoW Engine
  S->>T: initialize and fund: the adapter decides, the buyer receives
  B->>A: ready? (simulated)
  A-->>B: reference to write, USDC to expect
  Note over B: pays by SPEI, gets the bank's receipt
  B->>A: prove: the receipt
  A->>E: did a registered bank sign this?
  A->>T: approve_milestone, release_funds
  T->>B: USDC
```

| What happens | Call | Who gets the USDC |
|---|---|---|
| The seller sees the pesos | `confirm`, signed by the seller. No bank data goes on-chain | Buyer |
| The seller says nothing, or opens a dispute | `prove`, with the bank's receipt. Anyone may send it | Buyer |
| Nobody paid | The seller opens a dispute in Trustless Work's contract. After `prove_by`, anyone calls `expire` | Seller |

Each ending is kept in this contract's state: `settlement(escrow)` returns the recipient, whether a bank receipt released it and that receipt's hash, the token, the recipient's measured balance change during the payout and the ledger. The recorded amount is measured, not the nominal payout; a successful call that moves no tokens records `0`. A receipt can be read from it after RPC providers drop the transaction. A failed transfer writes no settlement and leaves the accepted proof pending for `retry_payout`.

`prove` records the accepted proof before attempting payout. A successful call can leave a pending
payment when Trustless Work cannot transfer the funds. Read `pending_proof(escrow)` or watch for the
`settled` event before showing a payout as complete. Anyone can call `retry_payout(escrow, terms)` after
the cause is resolved, even after `prove_by`. `record_proof` accepts the receipt without attempting
payout. A pending proof prevents both seller confirmation and timeout refund.

**Seen working:** [three escrows on testnet](TESTNET.md), on a build of Trustless Work's own contract.

## Use it

1. Agree on the terms: both accounts (as `sha256(salt || CLABE)`), the pesos, and three times.
2. Create a Trustless Work single-release escrow (v2):
   - `approver`, `release_signer` and `dispute_resolver`: this contract
   - `receiver`: the buyer. `service_provider` or `platform`: the seller, who then can open a dispute
   - first milestone's `description`: what `terms_hash(terms)` returns. `platform_fee`: 0
3. Call `accept(escrow)` once. The seller funds the escrow.
4. **The buyer simulates `ready(escrow, terms, account, salt)` right before paying, and pays only if it answers.** It
   checks all of the above, that the money is there, and that `account` is the one in the terms.

## What was hard

- **The terms are in the escrow itself.** Their hash is the milestone's description, which Trustless Work locks once
  there is money in it. So the adapter stores no terms, and nobody can register false ones.
- **A copy of an escrow could use up a receipt.** The payment's reference comes from the escrow's address, the adapter
  keeps each reference for one escrow, and it accepts only Trustless Work's own code, by its hash.
- **Their fee address comes from the caller.** The adapter fixes it when it is deployed.
- **A platform could block a payout** by adding a milestone, or by refusing its fee. The buyer answers the first with a
  dispute, which the receipt resolves. The second is why `ready` refuses a platform fee.
- **Error numbers start at 101.** Lower ones are Trustless Work's, passed on as they are.

## Limits

- **An example, not a product.** It is not audited and was not reviewed like the main contracts. Trustless Work did not
  make or check it.
- **SPEI only,** and single-release escrows only.
- **No bond.** A buyer who never pays costs the seller time, and Trustless Work's 0.3% on the refund.
  [PoW Escrow](../../contracts/escrow) makes both sides post one.
- **A seller who is silent does not lose** here, unlike in PoW Escrow. So a buyer whose seller does not confirm must show the
  receipt, and it is then public.
- **More than the agreed amount stays in the escrow** on a normal release. Fund it exactly.
- **The peso price and token amount are separate.** `terms.minor` is the SPEI amount in centavos checked against the receipt; `escrow.amount` is the token units checked against the funding and paid out. They are not equated and the adapter does not convert between them.
- **`ready` does not check `terms.payer_commit`** because the buyer's sending account is not an input; the buyer must
  verify it off-chain before paying, or `prove` will reject the receipt with `WrongPayer`.
- **Some receipts carry no payer account.** In 4 of 14 public real CEPs the payer account is `NA`: 2 of 4 from HSBC and
  2 of 3 from MIFEL, whose other receipts do carry it. `prove` then fails with `WrongPayer`, and only the seller's
  `confirm` can release. This stays closed on purpose: accepting a receipt without a payer would let a scammer
  claim tokens with a stranger's payment that quotes the reference. Pay by SPEI from the committed CLABE account.
- **Two adapters run on testnet.** The three-escrow recording (`CDKP74RZ…`, 20 Dec 2026) predates the one-decimal
  amount rule, `settlement` and funded V2 orders. The V2 canary adapter (`CC35OOIV…`) has them: its WASM SHA-256
  `ca5293ec…` in [`testnet-canary.json`](../../experiments/pacto-v2/testnet-canary.json) equals the
  `pow_trustless_work.wasm` that the `trustless-work` CI job built from `main` at `32a93cf`. The daily rent job renews
  both.
- **`ready` checks trustline existence and authorization, not capacity.** Soroban contracts cannot read a classic
  account's trustline limit or buying liabilities, so `ready` only checks SAC `authorized()` for the buyer, the
  seller, and (when the fee is non-zero) `fee_to`. If any of those classic trustlines lacks free capacity for the
  transfer amount, `ready` still answers and the later payout or refund will fail. An accepted proof
  stays pending while the payout is unavailable.
- The limits of the [key registry](../../SECURITY.md) apply here too.

## Tests

```bash
cargo test --release -p pow_trustless_work                                  # on a small stand-in
TW_WASM=/path/to/their/escrow.wasm cargo test --release -p pow_trustless_work  # on their contract
```

38 default tests, including five funded V2 scenarios. The funded ABI is scoped to the [Pacto experiment](../../experiments/pacto-v2/README.md#funded-v2-experiment). CI [builds](../../.github/workflows/trustless-work.yml)
Trustless Work from a fixed commit and runs the tests with the three compiled contracts. The optional
testnet recording expects a deployed Engine with an active `spei_scope` for the demo key.
