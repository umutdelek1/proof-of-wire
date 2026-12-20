<p align="center">
  <a href="https://proof-of-wire.vercel.app/"><img src="web/public/share.png" width="820" alt="Proof of Wire. The bank already signed it, Stellar checks it. A SPEI receipt with five checks marked, signed by the bank, sends 300 USDC from the seller to the buyer."></a>
</p>

<p align="center">
  <a href="https://github.com/umutdelek1/proof-of-wire/actions/workflows/ci.yml"><img src="https://github.com/umutdelek1/proof-of-wire/actions/workflows/ci.yml/badge.svg" alt="ci"></a>
  <a href="https://github.com/umutdelek1/proof-of-wire/actions/workflows/testnet.yml"><img src="https://github.com/umutdelek1/proof-of-wire/actions/workflows/testnet.yml/badge.svg" alt="testnet"></a>
  <a href="https://github.com/umutdelek1/proof-of-wire/actions/workflows/pages.yml"><img src="https://github.com/umutdelek1/proof-of-wire/actions/workflows/pages.yml/badge.svg" alt="web"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="license: MIT"></a>
  <a href="#deployed-on-stellar-testnet"><img src="https://img.shields.io/badge/Stellar-testnet%20only-ffd60a.svg" alt="Stellar testnet only"></a>
  <a href="#honest-limits"><img src="https://img.shields.io/badge/audit-not%20yet-lightgrey.svg" alt="audit: not yet"></a>
</p>

<p align="center">
  <a href="https://proof-of-wire.vercel.app/"><b>Live demo</b></a> ·
  <a href="https://proof-of-wire.vercel.app/#/proof-center">Proof Center</a> ·
  <a href="deploy/TESTNET.md">Testnet transactions</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="SECURITY.md">Security</a>
</p>

---

# Proof of Wire

**Resolve disputed USDC trades with bank-signed payment records.** PoW Escrow lets P2P marketplaces
resolve bank-transfer disputes on Stellar. It checks signed payment records for Mexico's SPEI and the
UK's Faster Payments. The public demo uses synthetic bank keys and test assets.

When buyer and seller agree, no bank data goes on-chain. When the seller disputes, the buyer hands the contract the
record the bank already signed, and the contract checks the signature, the accounts, the amount and the order before it
moves the USDC.

## What it does

| Part | What it does |
|---|---|
| **PoW Escrow** | Holds the seller's USDC and both bonds. A dispute is settled by the bank-signed record, not by staff |
| **PoW Engine** | Keeps the registry of bank keys, checks that a registered key signed these exact bytes in five schemes, and marks each document as used, once per app |
| **RSA verifier** | RSA-2048 in C without libraries, 9.5 KB of WASM, because Stellar has no native RSA |
| **PoW Mint** | A peso token minted only against a signed deposit receipt. A late redemption is paid from the issuer's USDC bond |
| **Trustless Work adapter** | Puts the same check in the approve, release and dispute roles of a Trustless Work escrow, whose contract is unchanged |
| **Web app** | The guided demo, public receipts and the Proof Center, in English and Spanish, with no backend |

## At a glance

- **Live demo:** [Open the demo](https://proof-of-wire.vercel.app/) and select **Watch a dispute**. Finish at **View public receipt**. Runs on testnet without a wallet. [GitHub Pages mirror](https://umutdelek1.github.io/proof-of-wire/)
- **Verifiable results:** [Proof Center](https://proof-of-wire.vercel.app/#/proof-center), [recorded testnet transactions](deploy/TESTNET.md) and [browser test runs](https://github.com/umutdelek1/proof-of-wire/actions/workflows/pages.yml)
- **Problem:** When a P2P buyer and seller disagree about a bank transfer, the platform needs evidence it can verify
- **For:** People trading USDC for pesos or pounds and the P2P marketplaces and escrow services that serve them
- **What we built:** PoW Escrow is the main product. PoW Engine verifies signatures for Escrow, the independent Trustless Work adapter and PoW Mint, a second use for the same verification engine
- **Stellar tools:** Soroban contracts, Stellar Asset Contract, contract auth and events, Stellar SDK, Stellar CLI, Stellar Wallets Kit ([details](#how-it-uses-stellar))
- **Run it:** `cargo test --release` for the contracts, `cd web && npm ci --ignore-scripts && npm run dev` for the site ([details](#run-it))
- **Status:** Stellar testnet only. A professional audit is pending
- **Hackathon:** Rise In **Build Your Bridge**, track **Payments & Remittances**
- **Team:** [Umut Delek](https://github.com/umutdelek1)
- **License:** [MIT](LICENSE)

Two disputes on testnet, as the live site shows them:

| A forged receipt: refused, the seller is refunded | The receipt the bank signed: verified, the buyer is paid |
|---|---|
| [![Order 3: every fact is right, but the last check, signed by the bank, fails with BadSignature](docs/forged.jpg)](https://proof-of-wire.vercel.app/#/recorded/3) | [![Order 2: all eight checks pass and the USDC goes to the buyer](docs/proven.jpg)](https://proof-of-wire.vercel.app/#/order/2) |

**Contents:** [Where to look first](#where-to-look-first) · [Problem](#the-problem) · [How it works](#how-it-works) ·
[Who could cheat](#who-could-cheat-and-what-stops-them) · [Try it](#try-it-in-two-minutes) · [Stellar](#how-it-uses-stellar) ·
[Testnet](#deployed-on-stellar-testnet) · [Evidence](#evidence) · [Build on it](#use-it-in-your-own-contract) · [Who would pay](#who-would-pay-for-it) · [Run it](#run-it) ·
[Status and roadmap](#what-works-today-and-what-comes-next) · [Limits](#honest-limits) · [Questions](#questions-people-ask) ·
[How it was built](#how-it-was-built)

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (diagrams, data, every function and error) and
[`SECURITY.md`](SECURITY.md) (what reviews found, and what we accept). For AI agents and new contributors:
[`AGENTS.md`](AGENTS.md) (commands, sources of truth, repository rules) and a plain summary for language models at
[`/llms.txt`](https://proof-of-wire.vercel.app/llms.txt).

## Where to look first

| Question | Short answer | Where to check |
|---|---|---|
| Does it work? | Yes, on testnet. Open the site and press **Watch a dispute** | [Live demo](https://proof-of-wire.vercel.app/), [recorded transactions](deploy/TESTNET.md) |
| What does a release prove? | A successful bank proof sets `proven(id)` to `true`. An ordinary release leaves it `false` | [Order 1: ordinary release](deploy/TESTNET.md#escrow--mx-spei--optimistic-release-receipt-never-revealed--released), [Order 2: bank proof](deploy/TESTNET.md#escrow--mx-spei--seller-disputes-valid-receipt-revealed-released--released) |
| Is the problem real? | P2P sellers and platforms have to decide whether a disputed bank transfer was made | [The problem](#the-problem), with sources |
| Why does it need Stellar? | Soroban can verify a bank signature and settle USDC escrow in the same contract flow | [How it uses Stellar](#how-it-uses-stellar) |
| What is new? | In the proof-based dispute path, the escrow checks the bank's signature and the terms of the order | [What is different here](#what-is-different-here) |
| Does it work with other Stellar projects? | Yes. It already decides escrows on Trustless Work's own contract, on testnet | [The adapter](#it-already-works-with-trustless-work), [its transactions](adapters/trustless-work/TESTNET.md) |
| Who would pay for it? | Platforms, per dispute solved. Nobody pays today | [The plan](#who-would-pay-for-it) |
| Is the code tested? | 202 contract tests, 621 of 621 Wycheproof vectors, 22 browser tests | [Evidence](#evidence) |
| What is not real yet? | The banks are simulated. Nothing is audited or on mainnet | [Status](#what-works-today-and-what-comes-next), [limits](#honest-limits) |

## The problem

**P2P sellers have to believe a screenshot.** Someone sells USDC for pesos, and the buyer sends a picture of a
transfer. Binance [warns its P2P users](https://www.binance.com/id/blog/c2c/5655467775226114828) about buyers who
fake that proof to get the crypto released. Platforms answer by holding the funds and judging disputes by hand.

### Who has this problem

| Who | Today | With Proof of Wire |
|---|---|---|
| **Someone selling USDC for pesos,** for example a family cashing out money sent from abroad | Decides from a screenshot, or waits for the platform's staff | The USDC leaves the escrow only if they confirm, stay silent, or the contract checks the bank's signed receipt |
| **The buyer who really paid** | Can be denied, and must convince a person | Shows the signed receipt to the contract, which pays |
| **A P2P platform or escrow service** | Pays people to judge disputes | Adds one contract call. The document decides, not staff |

Mexico is the first rail because the pieces are already there. Its SPEI network carried
[7,308 million transfers in 2025](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf),
and the country received
[61.8 billion dollars in remittances](https://expansion.mx/economia/2026/02/03/golpe-remesas-mexico-peor-caida-2025) that year.
People there are already told to
[look a transfer up on Banco de México's site](https://grupoanimal.mx/explicaciones/transferencia-bancaria-falsa-comprobante)
before they believe a receipt. Proof of Wire makes the contract do that check. These figures show the size of the
rails, not our users: this is a testnet demo.

### What banks already sign

The escrow needs a signed payment record, and banks already produce one:
- **Mexico:** every credited SPEI transfer has an electronic receipt, the CEP, with
  [a certificate number and a digital seal](https://www.banxico.org.mx/servicios/mi-spei_-transferencias-ban.html).
  The receiving bank signs it, as the receipt itself states ("firma provista por la institución receptora del pago"), and
  Banco de México publishes it.
- **UK:** the Open Banking standard lists the bank's answer about a payment as
  [a signed response](https://openbankinguk.github.io/read-write-api-site3/v4.0/resources-and-data-models/pisp/domestic-payments.html).

## How it works

```mermaid
flowchart LR
  B[Bank] -- signs --> R[Payment record]
  R -- "only if disputed" --> X[PoW Escrow<br/>USDC for MXN or GBP]
  R -- "every deposit" --> M[PoW Mint<br/>peso stablecoin]
  X -- "who signed this?" --> E[PoW Engine<br/>registry of bank keys]
  M -- "who signed this?" --> E
  E --> V[RSA verifier<br/>WASM, for Mexico and the UK]
  E --> H[Native secp256k1 and secp256r1<br/>for the other schemes]
```

The work is split in two. The **engine** answers one question: did a registered key sign these exact bytes? The
**apps**, escrow and mint, read the document and decide what it is worth. So a new use needs a new app, not a new engine.

**An escrow order, step by step:**
1. The seller locks USDC. The buyer takes the order and posts a bond.
2. The buyer pays by bank transfer and writes the order's reference in it, such as `BYBEUFHZZIWSC2`.
3. The buyer claims, publishing only a **hash** of the bank's record.
4. **Normal end:** the seller confirms, or stays silent until the window closes. The buyer gets the USDC, and no
   bank data ever goes on-chain. (An order can be opened in strict mode, where silence counts as a dispute.)
5. **Dispute:** the seller posts a bond and challenges. The buyer must show the signed record. The contract checks
   it and releases the USDC. If the buyer cannot show one, the seller gets the USDC back and keeps the buyer's bond.

If the escrow cannot deliver a payout, it records the amount as pending for that recipient. The order
can still finish. The recipient can check `owed(to, token)` and call `withdraw(to, token, amount)` once
they can receive the token. See [funds held for withdrawal](contracts/escrow/README.md).

```mermaid
stateDiagram-v2
  [*] --> Open: seller locks USDC
  Open --> Taken: buyer posts a 20% bond
  Open --> Refunded: nobody took it in time
  Taken --> Claimed: buyer publishes the receipt's hash
  Taken --> Released: seller confirms
  Taken --> Refunded: buyer never claimed
  Claimed --> Released: seller confirms or stays silent, or buyer proves
  Claimed --> Challenged: seller posts a 2% bond
  Challenged --> Released: receipt is valid, or seller gives in
  Challenged --> Refunded: no valid receipt in time
```

Lying costs money on both sides:

| How the order ends | The buyer gets | The seller gets |
|---|---|---|
| Seller is paid, and confirms or stays silent | The USDC and their own bond | The pesos or pounds, by bank |
| Seller disputes, and the buyer proves the payment (or the seller gives in) | The USDC, their own bond **and the seller's bond** | The pesos or pounds, by bank |
| Seller disputes, and the buyer cannot prove it | Nothing | The USDC, their own bond **and the buyer's bond** |
| Buyer takes the order and never claims | Nothing | The USDC **and the buyer's bond** |

The weak spot is a seller who does not watch: if nobody disputes a false claim in time, the buyer gets the USDC. Strict
mode closes it, because then silence makes the buyer show the receipt.

**What the contract checks in a dispute** (`prove` in [`contracts/escrow/src/lib.rs`](contracts/escrow/src/lib.rs)):
it is the document the buyer claimed with, a registered bank key signed it, it went to the seller's account, it came
from the buyer's declared account, the amount is exact, it names this order and no other, it was paid in time, and
it was not used before. On the UK rail the bank must also say that the payment has settled.

**PoW Mint is a second use for the same verification engine.** A signed deposit receipt is the only way to mint, and the
amount is read from the receipt. If the issuer does not pay a redemption in time, the holder is paid from the
issuer's USDC bond, and an account's first default halts minting.

This limits what a minting key can do. In 2026, a [compromised Resolv key](https://www.halborn.com/blog/post/explained-the-resolv-hack-march-2026)
and a [compromised StablR signer](https://www.theblock.co/news/regulation/2026-05-24-stablrs-eurr-and-usdr-depeg-after-attacker-mints-13-5-million-in-unbacked-tokens-through-multisig-exploit-402429)
led to unbacked issuance.

### What is different here

| Approach | Who says the bank transfer happened |
|---|---|
| P2P platform | The platform's staff, looking at screenshots |
| Escrow with named approvers | The people or service given the approver role |
| [Peer, formerly ZKP2P](https://ethsystems.org/vendors/peer/) | An off-chain attestation service that checks zkTLS proofs; the contract checks the service's signature |
| **Proof of Wire** | **The bank's own signature, checked by the contract.** You still trust whoever registers the bank keys |

## Who could cheat, and what stops them

Each row is a test you can run: `cargo test --release o06` runs the test whose name starts with `o06`.

| Who | What they try | What happens | Test |
|---|---|---|---|
| Buyer | Forges or edits a receipt | `BadSignature` | `o06`, `m06`, `u02`; order 3 in [`TESTNET.md`](deploy/TESTNET.md) |
| Buyer | Pays less, pays another account, or lets a stranger pay | `WrongAmount`, `WrongBeneficiary`, `WrongPayer` | `o06`, `u02`, `m05` |
| Buyer | Shows a UK payment the bank has not settled | `NotSettled` | `u02` |
| Buyer | Uses one transfer for two orders, or for an order and a mint | A transfer that names two things pays for neither. One that names one thing pays only for that | `a03`, `b06` |
| Buyer | Claims without paying | The seller disputes and keeps the buyer's bond | `o03` |
| Seller | Says the money never came | The buyer proves it and takes the seller's bond | `o04` |
| Seller | Marks the receipt as used, so the buyer cannot show it | Each app has its own used list | `a01` |
| Thief with the mint's admin key | Prints tokens | No key can mint, only a signed deposit | `m03` |
| Thief with the engine's admin key | Registers a fake bank | The key waits, and the guardian revokes it (needs a delay above 0; the demo uses 0) | `k03`, `m10`, `o13` |
| Thief with one of three registry keys | Registers a fake bank, when the admin needs two of three signatures | The network refuses the transaction: `txBadAuth` | [Run on testnet](examples/shared-registry/TESTNET.md), on a second copy of the engine |
| Thief with one of the two engine roles | Takes over the registry | Changing roles needs both signatures | `k15` |

What these rules do **not** stop is in [Honest limits](#honest-limits).

## Try it in two minutes

Open the [live demo](https://proof-of-wire.vercel.app/). The page makes its own testnet accounts and you
play both sides. You can also connect Varial (formerly Freighter), xBull or Albedo and play one side yourself.

Press **Watch a dispute** to follow one order through to settlement on testnet. An invalid signature is refused and the
matching, signed receipt releases the USDC. Open **View public receipt** to see the order status and proof, with a link
to the escrow contract on Stellar Expert. The home page also lets you compare four sample receipts before opening an order.

1. **Orders:** open an order, take it, pay, claim, then challenge. Press **Try a forged signature**: the contract
   answers `BadSignature`. Press **Prove payment**: it releases the USDC.
2. **UK rail:** choose "Payment still pending". The contract answers `NotSettled`.
3. **Mint:** launch your own stablecoin and keep its admin key. Then try to sign your own deposit, edit an amount,
   reuse a receipt or take the bond. All four are refused.
4. **Engine:** verify one document for each of five signature schemes, then the same document with one bit flipped.
5. **Share a receipt:** open **View public receipt** from a settled order or [recorded order 2](https://proof-of-wire.vercel.app/#/recorded/2).
   The link names the testnet deployment and the order. A fresh browser reads the escrow's decision from that contract
   and checks the token transfer separately; a transaction older than the RPC's history is read from the Stellar
   Expert archive and labelled so. [How a receipt is checked](docs/ARCHITECTURE.md#public-receipts).
6. **Who adds the bank's key:** on the [Engine page](https://proof-of-wire.vercel.app/#/engine/keys), the key registry read
   live from the contract: who can add a key, who can revoke one, and that the forger's key is not in it.
7. **Check the record:** the [Proof Center](https://proof-of-wire.vercel.app/#/proof-center) links the public receipts and
   Stellar Explorer transactions of the recorded examples, so the accepted receipt, the refusal and the transfer can each
   be checked on their own.

The whole site is also [in Spanish](https://proof-of-wire.vercel.app/?lang=es). To replay the guided dispute in
Playwright, run `npm run build` and then `npm run e2e -- --grep "Watch a dispute"` from `web/`.

The guided dispute uses testnet transactions and synthetic bank receipts. A refusal shown in simulation leaves no
transaction. The home page's example comparison can also run a signature check in the browser when testnet is unavailable.

## How it uses Stellar

The design rests on two things Stellar has: computation cheap enough to check RSA in a contract, and an asset
whose minting can be handed to a contract.

| Stellar feature | What it does here | Where |
|---|---|---|
| **Soroban contracts** (soroban-sdk 30) | Engine, escrow and mint. The apps call the engine across contracts. None of the three can be upgraded | [`contracts/`](contracts) |
| **Metered WASM** | Runs our own RSA-2048 verifier, because the network has no native RSA. About 25M CPU of the 400M a testnet transaction may use | [`verifier/cepverify256.c`](verifier/cepverify256.c) |
| **Native crypto** | `sha256`, `secp256k1_recover` and `secp256r1_verify`, for the other signature schemes | [`contracts/engine/src/lib.rs`](contracts/engine/src/lib.rs) |
| **Stellar Asset Contract** | The mint contract becomes the asset's admin, then the issuer account is locked. No issuer key can mint after that. Escrowed funds and bonds are ordinary Stellar assets such as USDC | [`contracts/mint/src/lib.rs`](contracts/mint/src/lib.rs), [`deploy/run.mjs`](deploy/run.mjs) |
| **Contract auth** | `require_auth` on every party. Opening a mint account needs two signatures, the issuer's and the user's | all contracts |
| **Contract events** | Every step is an event, so a seller can be alerted to a claim and anyone can watch for new bank keys | all contracts |
| **State rent** | `keep_alive()` extends contract instance and code TTL. The engine also renews individual bank keys with `keep_key_alive(key_id)` and on successful proof consumption | all contracts |
| **Wallets and SDK** | Stellar Wallets Kit, `@stellar/stellar-sdk`, and TypeScript clients generated by `stellar contract bindings` | [`web/src/`](web/src) |

<!-- testnet:cost:start -->
**CPU cost, measured on testnet:** proving a SPEI dispute used
[28.9M CPU](deploy/TESTNET.md#escrow--mx-spei--seller-disputes-valid-receipt-revealed-released--released)—about
26× the [1.13M CPU](deploy/TESTNET.md#escrow--mx-spei--optimistic-release-receipt-never-revealed--released)
of an undisputed `finalize` (7.7× across the whole order, 33.2M vs 4.3M). A UK dispute took
[50.5M CPU](deploy/TESTNET.md#escrow--uk-faster-payments--seller-disputes-bank-signed-response-revealed-released--released),
because the contract also reads the bank's JSON.
<!-- testnet:cost:end -->

## Deployed on Stellar testnet

<!-- testnet:contracts:start -->
| Contract | Address |
|---|---|
| PoW Engine | [`CD5LHSIZ2SAEYDJIOAM56EHLTO2HGIYGSSNKPI643YNTF6XPJKDIRJXO`](https://stellar.expert/explorer/testnet/contract/CD5LHSIZ2SAEYDJIOAM56EHLTO2HGIYGSSNKPI643YNTF6XPJKDIRJXO) |
| RSA verifier | [`CCA4TL2XM6OLL75EGXCTD23V76JDVIRXADLZ6BXQA4KRVKSMS76INWA6`](https://stellar.expert/explorer/testnet/contract/CCA4TL2XM6OLL75EGXCTD23V76JDVIRXADLZ6BXQA4KRVKSMS76INWA6) |
| PoW Escrow | [`CCF2HURKIAX5TM3I7D7P5D4RJ74JL5WTSGSUKHYVWK2XQ3K23PVM7FJC`](https://stellar.expert/explorer/testnet/contract/CCF2HURKIAX5TM3I7D7P5D4RJ74JL5WTSGSUKHYVWK2XQ3K23PVM7FJC) |
| PoW Mint | [`CCECOBGNGIPA4BUO6QCZNV76RUT3SYQQZL5YCXEI54M4YBFV2C2QBNID`](https://stellar.expert/explorer/testnet/contract/CCECOBGNGIPA4BUO6QCZNV76RUT3SYQQZL5YCXEI54M4YBFV2C2QBNID) |
<!-- testnet:contracts:end -->

[`deploy/TESTNET.md`](deploy/TESTNET.md) links every transaction of the recorded run: four orders (released
without a dispute, released after one, refunded after a forged receipt, and a UK dispute) and a full mint cycle. A
[workflow](.github/workflows/testnet.yml) deploys and replays all of it when dispatched for `main` from GitHub Actions.

## Evidence

Each claim, and where to check it:

| Claim | Check |
|---|---|
| **202 tests pass:** engine 26, escrow 75, mint 50, payment reference 2, verifier harness 6, example for builders 5, Trustless Work adapter 38 | `cargo test --release`, or the [ci runs](https://github.com/umutdelek1/proof-of-wire/actions/workflows/ci.yml) |
| **RSA verification:** passed 621 of 621 Google Wycheproof vectors and 13 targeted cases inside the Soroban host | [`verifier/harness`](verifier/harness/src/lib.rs) |
| It agrees with OpenSSL on valid, forged and badly padded signatures: 20,000 compared, 0 differences | [`tools/compare_openssl.py`](tools/compare_openssl.py); ci runs 3,000 |
| The tests notice bugs: 26 planted in the latest changes, 26 caught | [`tools/mutants.py`](tools/mutants.py) |
| **Browser coverage:** 22 browser tests, 12 of them on live testnet. Includes wallet-funded escrow, mint redemption, historical receipts and the Spanish language switch | [`web/e2e`](web/e2e), [Browser CI](https://github.com/umutdelek1/proof-of-wire/actions/workflows/pages.yml) |
| **Trustless Work:** 38 default adapter tests, with three escrows recorded for the earlier ABI on Trustless Work's own code | [workflow](.github/workflows/trustless-work.yml), [transactions](adapters/trustless-work/TESTNET.md) |
| Escrow balance conservation, including pending payouts, matched an independent model over 420,000 random calls | `z01` in [`contracts/escrow/src/fuzz.rs`](contracts/escrow/src/fuzz.rs), with `FUZZ=6000` |
| The mint stays backed by proven deposits and inside its daily cap: 80,000 random calls | `z01` in [`contracts/mint/src/fuzz.rs`](contracts/mint/src/fuzz.rs), with `FUZZ=1000` |
| The UK JSON reader was checked against `serde_json` on 3,000,000 random and damaged documents | `z03` in [`contracts/escrow/src/fuzz.rs`](contracts/escrow/src/fuzz.rs), with `FUZZ=3000` |

Claims about cheating, each with its test, are in [the table above](#who-could-cheat-and-what-stops-them). The documents are
checked too: ci fails if this page names a test, a file or a contract address that does not exist, or a wrong number of
tests ([`tools/check_docs.py`](tools/check_docs.py)).

**Reviews.** [`SECURITY.md`](SECURITY.md) records findings from the review rounds, related regression tests and
assumptions that remain. A professional audit is pending.

## Use it in your own contract

Any Soroban contract can verify and consume a signed SPEI receipt with one call:

```rust
let proof = engine.consume_spei(&me, &key_id, &signed, &sig);
```

The Engine checks the beneficiary's institution against the registered SPEI signing scope. It records successful
consumption once for the exact signed bytes and the calling contract. An application
that needs to prevent reuse across different documents for one payment must track the payment itself. Your contract
also checks the account, the amount and its own reference. [`examples/bank-approval`](examples/bank-approval)
checks the issuer and signature scheme before consuming a document and includes five tests. The
[Engine page](https://proof-of-wire.vercel.app/#/engine/build) shows the same code to copy.

### It already works with Trustless Work

[Trustless Work](https://www.trustlesswork.com) runs escrows on Stellar in which named people approve, release and resolve. Our
[adapter](adapters/trustless-work) takes those three roles and looks at the bank's signature instead. Their contract
holds the money and is not changed. On testnet:

| Escrow on Trustless Work's contract | Result |
|---|---|
| A forged receipt, then the bank's own | [Refused, then released to the buyer](adapters/trustless-work/TESTNET.md#a-forged-receipt-is-refused-then-the-banks-own-releases-the-escrow) |
| The seller disputes although the pesos came | [The receipt resolves it for the buyer](adapters/trustless-work/TESTNET.md#the-seller-disputes-although-the-pesos-came-the-receipt-resolves-it-for-the-buyer) |
| Nobody pays | [The seller gets the USDC back](adapters/trustless-work/TESTNET.md#nobody-pays-the-seller-gets-the-usdc-back-two-minutes-here-so-that-it-fits-in-a-test) |

We wrote it from their public code. They did not make or check it, and it has had no outside review.

## Who would pay for it

Nobody pays today: the contracts take no fee. This is the plan we would test first. The prices are our guesses, next to what
similar services take.

| Who pays | For what | First price to test | What others take |
|---|---|---|---|
| **A P2P platform or escrow service** | A dispute settled by the bank's signature, not by its staff | 1 USDC per proven dispute | Stripe charges businesses in Mexico [150 pesos per card dispute](https://stripe.com/en-mx/pricing) |
| **People who trade on our own escrow** | A completed order | 0.3% | Trustless Work takes [0.3% of released funds](https://docs.trustlesswork.com/trustless-work/technology-overview/escrow-lifecycle/release-phase). Binance P2P charged advertisers [0 to 0.35%](https://www.binance.com/en-BH/support/announcement/binance-p2p-will-update-maker-fees-for-17-fiat-markets-6634ad20203945539ce9c730311dcb30) in 2023 |
| **A stablecoin issuer** | Minting tied to bank receipts | To agree with the first issuer | |

- **The first customer is a platform that already has trades.** 1,000 orders of 300 USDC a month on our own escrow would bring
  900 USDC at 0.3%. That is an example, not a forecast, and it does not pay for an audit.
- **Operating costs.** [Testnet CPU measurements](#how-it-uses-stellar) show the on-chain work for a dispute.
  Production costs would also include bank key management, an audit and legal advice in each country.
- **The engine stays free.** The code is MIT, and any contract can call it.
- **Not built:** a fee in the escrow. It needs a new version of the contract, and another review.

## Run it

You need **Rust** (stable) for the contracts and **Node 22** for the site. No keys, accounts or `.env` file: the contracts'
addresses are in [`deploy/testnet.json`](deploy/testnet.json), and the page funds its own testnet accounts.

```bash
# Contracts: Rust (stable)
git clone https://github.com/umutdelek1/proof-of-wire && cd proof-of-wire
cargo test --release             # 202 tests
cargo test --release a03         # one claim from the table above

# Web app against the live testnet contracts: Node 22
cd web && npm ci --ignore-scripts
npm run dev                      # http://localhost:5173
```

Optional:
```bash
stellar contract build           # contracts to WASM; needs stellar-cli 30+ and the wasm32v1-none target
verifier/build.sh                # rebuild the RSA verifier from C; needs clang and lld
vectors/generate.sh              # new synthetic keys and receipts; needs Python 3 and `cryptography`
FUZZ=1000 cargo test --release fuzz   # longer random runs
python3 tools/mutants.py         # plant 26 bugs, one at a time; about 25 minutes
cd web && npm run e2e            # browser tests on testnet, about 13 minutes
```

To deploy your own copy to testnet, see [`deploy/README.md`](deploy/README.md).

For offline CEP intake and signature interoperability checks, see the [local CEP harness](docs/CEP-LOCAL.md). Its test vectors are synthetic.

| If this happens | Do this |
|---|---|
| `stellar contract build` does not know the target | `rustup target add wasm32v1-none` |
| The page says that the wallet is not on testnet | Switch the wallet's network to testnet. The page refuses any other |
| A step on testnet takes long | Wait. The page sends a dropped request again by itself. If testnet is down, the recorded orders are in [`TESTNET.md`](deploy/TESTNET.md) |
| You want to start over in the demo | Clear this site's data in the browser. The demo accounts are kept only there |

**Built with:** Rust and soroban-sdk 30, C without libraries for the RSA verifier, TypeScript 6, Vite 8, lit-html 3,
`@stellar/stellar-sdk` 17.4, Stellar Wallets Kit 2.8, Playwright, and stellar-cli 30.1.

### Repository map

| Path | What is in it |
|---|---|
| [`contracts/engine`](contracts/engine) | **PoW Engine.** Verifies signatures in five schemes: RS512 (Mexico), PS256 (UK), RS256 (India e-invoice), ES256K (Saudi e-invoice), ES256. Holds the registry of bank keys |
| [`contracts/escrow`](contracts/escrow) | **PoW Escrow.** Orders, bonds, disputes, and the readers for both bank formats |
| [`contracts/mint`](contracts/mint) | **PoW Mint.** Deposits, redemptions, the issuer's bond and the daily cap |
| [`contracts/reference`](contracts/reference) | The rule that makes one payment count for one thing only |
| [`examples/bank-approval`](examples/bank-approval) | The smallest contract of your own that accepts a bank's signature, with tests |
| [`examples/shared-registry`](examples/shared-registry) | Three people behind the bank keys instead of one, run on testnet |
| [`adapters/trustless-work`](adapters/trustless-work) | The bank's signature in the roles of a Trustless Work escrow, with tests and testnet transactions |
| [`verifier`](verifier) | RSA-2048 in C without dependencies, 9.5 KB of WASM |
| [`web`](web) | The demo: Vite, TypeScript and lit-html, with no backend |
| [`deploy`](deploy) | Testnet deployment, recorded transactions and demo bank keys |
| [`vectors`](vectors) | Synthetic receipts, Google Wycheproof vectors, and one public sandbox e-invoice from India |
| [`tools`](tools) | Comparison with OpenSSL, planted bugs, and the check of these documents |
| [`docs`](docs) | [Architecture](docs/ARCHITECTURE.md), and the pictures in this README, taken from the live site on 18 December 2026 |
| [`design`](design) | Colours, type, components and logos |

The private keys in `deploy/demo-bank` are **public on purpose**. They play the banks on testnet, so that the demo
can sign fresh receipts in your browser. They protect nothing.

## What works today, and what comes next

| Works now, on testnet | Simulated | Not built |
|---|---|---|
| Signature checks in five schemes | The banks: synthetic keys and receipts in the real formats | Mainnet deployment |
| Escrow on SPEI and UK Faster Payments, with disputes | "USDC": a test asset, not Circle's | Connections to real banks |
| Mint, redemption, payout proof and default | | On-chain checks of certificate chains |
| Web app with wallet support | Trustless Work's fee address, in the adapter's run | Hiding the bank document in a dispute |
| | | A trial with real users |

**Next, in order:**
1. **Real bank keys.** Register the CEP certificates of Mexican banks, with a delay and several people behind the registry.
   [That setup already ran on testnet](examples/shared-registry), with invented people.
2. **A UK partner.** Only a licensed payment provider receives the bank's signed response.
3. **A professional audit,** before any real money.
4. **The engine for other builders.** The [example contract](examples/bank-approval) works today. The [Trustless Work adapter](adapters/trustless-work)
   does too, for SPEI. Next are the UK rail, a review, and a first platform that wants to use it.
5. **Privacy.** A zero-knowledge version of the RSA check, so a dispute does not publish the bank document.

## Honest limits

The full list is in [`SECURITY.md`](SECURITY.md). The ones that matter most:

- **You trust the key registry.** An admin adds bank keys and a guardian can revoke them. Every registered bank is
  believed about every account, not only its own customers'. The demo's admin is one test key. The same contract
  [also ran with three people](examples/shared-registry), two of whom must sign.
  The site shows this registry as the contract has it:

  [![Who adds the bank's key: the admin, the guardian, a waiting time of 0 in this demo, five active keys, and the forger's key, not registered](docs/keys.jpg)](https://proof-of-wire.vercel.app/#/engine/keys)
- **You trust the mint's issuer with the pesos.** The contract sees deposits and payouts, not the bank balance. The
  bond deters, but does not fully cover.
- **You trust the token issuer not to freeze or claw back funds.** Stellar assets can allow their issuer to freeze
  (deauthorize) accounts or claw back tokens held by a contract. A clawback from the escrow or the mint's bond breaks
  contract accounting and cannot be prevented on-chain. In `PoW Escrow`, a frozen or unreceivable recipient account no
  longer stalls settlement—the unpaid amount is kept as a pending balance the owner can pull later with `withdraw`—but
  clawback remains a trust assumption on the asset issuer.
- **A buyer must check the seller's account before paying.** The order stores only its hash. `pays_to` on the
  contract answers the question, and the demo asks it before the buyer pays.
- **Order amounts are public.** A normal claim publishes the bank document's fingerprint. Proving a payment submits the signed document on-chain.
- **No real personal data is in this repository.** The Mexican and UK records are invented.

## Questions people ask

**Why does this need a blockchain?** The USDC is already on one, and the missing part was knowing about the bank. A
contract that checks the signature itself leaves nobody who decides case by case, and so nobody to bribe or press. The
list of bank keys is still kept by people, in public.

**Why not an oracle?** An oracle is one more party to trust: it says what the bank said. Here the bank's own signature
reaches the contract, so whoever delivers it cannot change it. Anyone may submit the document.

**Could a bank lie?** Yes. A registered bank could sign a false receipt, as it could lie to its customers today. That is why
the registry should hold few banks, and why the guardian can revoke a key at once.

**What if a bank changes its key?** The admin registers the new one, which starts to work after the delay. A
dispute that needs a key nobody registered cannot be proven, so this must happen ahead of time.

**Is bank data public?** Order amounts and Stellar accounts are public. A normal claim records the receipt's fingerprint.
Proving a payment submits the signed document on-chain, which can include names and bank account numbers. The public
receipt view presents the order and proof status without displaying bank account details. The mint submits its receipts on-chain too.

**Does it hold real money?** No. It runs on testnet, with test tokens and invented bank records.

**Why five signature schemes when two rails work?** The engine checks signatures for any app. Escrow and mint read two bank
formats today. The other three show that the same engine works for e-invoices from India and Saudi Arabia and for P-256 signatures.

**Does it work with other escrows?** Any Soroban contract can call the engine, and the
[example](examples/bank-approval) shows how. For Trustless Work escrows there is a [ready adapter](adapters/trustless-work).

## How it was built

All the code here was written for this hackathon, during its December 2026 build period. Umut Delek leads the
project. The code and tests were written with Claude, an AI coding assistant, which is why it appears as the commit
author. That makes independent checks matter more, so the evidence above relies on outside references where they
exist: Google Wycheproof, OpenSSL, `serde_json` and transactions anyone can open on testnet.
