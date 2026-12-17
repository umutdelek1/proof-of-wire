# Proof of Wire

**The bank already signed it. Stellar checks it.**

When money moves between bank accounts, a bank already produces a digitally signed record of it:

- **Mexico:** the receiving bank signs a confirmation of each SPEI credit. Banco de México publishes
  it as a receipt, the CEP.
- **UK:** the Open Banking standard has the payer's bank sign its payment responses.
- **India and Saudi Arabia:** government systems sign every e-invoice.

Proof of Wire verifies those signatures **inside Soroban smart contracts**. A contract can then
act on a fiat payment with no oracle, no arbiter and no screenshot. What you still have to trust
is who registers the bank keys (see [Honest limits](#honest-limits)).

Built for the Rise In **Build Your Bridge** hackathon, track **Payments & Remittances**.
By [Umut Delek](https://github.com/umutdelek1).

```mermaid
flowchart LR
  B[Bank] -- signs --> R[Payment record]
  R -- "only if disputed" --> E[PoW Engine<br/>RSA / PSS / ECDSA on Soroban]
  E -- "valid + issuer + one-use" --> X[PoW Escrow<br/>USDC for MXN or GBP]
  E --> M[PoW Mint<br/>peso stablecoin backed by proven deposits]
```

## Try it
**Live demo: https://umutdelek1.github.io/proof-of-wire/**

It runs on Stellar testnet in your browser. You don't need a wallet: the page makes its own demo
accounts and you play both sides. Or connect Varial (formerly Freighter), xBull or Albedo and play
one side yourself. Things to try:
- Open an order, dispute it, and try a forged receipt before the signed one.
- On the UK rail, let the buyer claim with a payment the bank has not settled.
- Pay once for two orders, and watch the contract accept the transfer for neither.
- Launch your own peso stablecoin, keep its admin key, and try to mint without a deposit or take the bond.

Source and details: [`web/`](web). Browser tests walk these flows on testnet with real transactions.

## Live on Stellar testnet
Every push that changes the contracts or the deployment redeploys and replays the demo on testnet (`.github/workflows/testnet.yml`). The flows:

- **PoW Engine** verifies one document per scheme.
- **SPEI order, released optimistically** (the receipt is never revealed).
- **SPEI order, disputed and released** on a receipt in the real CEP format.
- **SPEI order, forged receipt:** refused as `BadSignature`, then refunded to the seller.
- **UK Faster Payments order, disputed and released** on the bank-signed Open Banking response.
- **PoW Mint full cycle:** deposit proven, wMXN minted, part redeemed, payout proven, with the issuer account locked.

**Contract IDs, transactions and CPU: [`deploy/TESTNET.md`](deploy/TESTNET.md)**

The bank keys are synthetic demo keys, not real ones.

## The problem
- **P2P crypto-for-fiat trades** run on trust. The seller has to believe a screenshot, or the
  platform has to hold the funds and judge disputes. Fake payment proofs are a standard scam.
- **Fiat-backed stablecoins** are minted by whoever holds the admin key. If that key is stolen,
  unbacked tokens can be minted at once.

In both cases the missing piece is the same: the chain cannot see the bank. But the bank
already signs what happened. Proof of Wire lets the chain read that signature.

## What is in this repo

| Part | What it does |
|---|---|
| [`contracts/engine`](contracts/engine) **PoW Engine** | Verifies bank- and government-signed documents. It supports five schemes: RS512 (Mexico CEP), RS256 (India e-invoice), PS256 (UK Open Banking), ES256K (Saudi ZATCA-style) and ES256 (P-256). Issuer keys live in a registry with an activation delay and a guardian. Each app gets its own one-use set, so nobody can use up a receipt in another app's name. |
| [`contracts/reference`](contracts/reference) **PoW Reference** | The rule that makes one payment count once. The transfer carries a reference such as `BYBKQXMTFABCD12`: what it pays for, a tag of the contract, and a number. The contract accepts a payment only if it names exactly one thing, the right one. |
| [`contracts/escrow`](contracts/escrow) **PoW Escrow** | Trades USDC (or any Stellar asset) for a bank transfer, on two rails: **Mexico SPEI** and **UK Faster Payments** (Open Banking). The happy path publishes only a hash. The bank document goes on-chain only if the seller disputes, and both sides post bonds. |
| [`contracts/mint`](contracts/mint) **PoW Mint** | A peso stablecoin whose only minter is the contract. Tokens are minted only against a deposit receipt signed by the receiving bank, and the amount is read from the receipt. If a redemption is not paid within the SLA, the holder is paid from the issuer's USDC bond, and an account's first default halts minting. The bond is a deterrent, not full cover (see [`SECURITY.md`](SECURITY.md)). |
| [`verifier`](verifier) | A dependency-free C implementation of RSA-2048 (PKCS#1 v1.5 SHA-512 and SHA-256, plus PSS), compiled to an 8 KB raw Soroban WASM. |
| [`design`](design) | The brand and UI kit: colour tokens (Paper and Ink themes), type, components CSS (receipt, checklist, timeline, pills), logos and usage rules. |
| [`vectors`](vectors) | Synthetic test vectors with fresh keys and invented accounts, the Google Wycheproof suites, and one public NIC sandbox e-invoice. |

## Stellar tools used
- **Soroban smart contracts** (soroban-sdk 30), including cross-contract calls between the apps and the engine.
- **Native host crypto:** `sha256`, `secp256k1_recover`, `secp256r1_verify`. RSA runs as metered WASM.
- **Stellar Asset Contract (SAC).** PoW Mint is the SAC admin of a classic Stellar asset. The issuer hands minting to the contract and locks its account, so the contract is the only minter. Bonds and escrowed funds are SAC tokens such as USDC.
- **Soroban auth** (`require_auth`, tested with `MockAuth`), storage rent anyone can pay ahead (`keep_alive`), and a contract event for every step.

## Evidence (all reproducible: see "Run it")

| | Result |
|---|---|
| Tests | **132 passing**: engine 18, escrow 61, mint 46, payment reference 2, verifier harness 5. 42 of them replay attacks or pin limits from our [reviews](SECURITY.md) |
| Randomised tests | Random histories compared with an independent model, and random documents with another parser: 420,000 escrow calls, 80,000 mint calls, 3,000,000 UK bank documents, 20,000 RSA signatures against OpenSSL. No disagreement left; they found two of the gaps listed in [`SECURITY.md`](SECURITY.md) |
| Independent crypto vectors | Google **Wycheproof**, run inside the Soroban host: **622/622** (PSS 108, RS256 257, RS512 257) |
| Mutation testing | Deliberate bugs injected, and the tests must fail. On the code changed on 17 December: **25/25** caught. After the first review, on the code changed then: **55/55** (contracts and payment reference). Before that review: engine 25/25, escrow SPEI 34/34, escrow UK 28/29 and PSS verifier 14/15 (each survivor is equivalent), mint 34/34 |
| Cost (Soroban metering) | RSA check ≈ 25–26M CPU (the limit per transaction is 400M on testnet, read in Stellar Lab on 16 December 2026). A whole dispute proof on testnet: ≈ 29M for SPEI, ≈ 50M for UK, which also reads the bank's JSON. ES256K ≈ 2.4–4.7M. ES256 ≈ 3.1M. Escrow happy path ≈ 0.4M |

**Attack cases covered** (each one fails as intended):
- Forged signatures.
- A payment from an account other than the one the buyer declared.
- A wrong amount, payee, reference or time.
- One payment used for two orders, two independent deployments, or an order and a mint.
- A receipt burned by the other side before the honest side can use it.
- A key registered under the wrong label or padding.
- A rogue "bank" key added by a stolen admin key.
- In UK JSON: an amount injected through a name field, duplicate fields, escaped keys, a trap in `Charges`, and the v3 and v4 status/reference formats.

## Run it
```bash
# Requirements: Rust (stable), Python 3 + `pip install cryptography`, clang + lld (only to rebuild the verifier)
verifier/build.sh            # optional: rebuild the RSA verifier WASM from C
vectors/generate.sh          # optional: fresh synthetic keys + upstream Wycheproof
cargo test --release         # 132 tests
FUZZ=1000 cargo test --release fuzz   # optional: longer random runs
stellar contract build      # needs stellar-cli 30+ (soroban-sdk 30 refuses plain cargo builds)
```
CI does all of this on every push (`.github/workflows/ci.yml`).

## Honest limits
The full list, with the attacks we closed, is in [`SECURITY.md`](SECURITY.md).

- **Synthetic data.** No real person's data is in this repo. The Mexico receipts and UK responses
  are synthetic, built with the real formats and algorithms but fake keys. The India vector is a
  public NIC sandbox document.
- **Partners needed for production.**
  - **UK:** only a licensed PISP receives the bank-signed response. The PISP cannot forge it, but it is needed.
  - **Mexico:** a real deployment registers the CEP certificate key of each receiving bank. A registered
    bank is believed about any account, not only its own customers'.
- **Certificate chains are not checked on-chain.** Issuer keys are registered by the engine admin
  behind a delay, and the guardian can revoke them. Both are trusted: revoking a genuine key while
  a dispute is open makes the honest side lose it.
- **PoW Mint proves flows, not balances.** Every token was backed at mint, and every redemption
  was paid or covered by the bond. It cannot see the reserve being drained in between.
- **Privacy.** In a dispute, the bank document goes on-chain. A zero-knowledge version of the RSA
  check is future work.

## License
MIT
