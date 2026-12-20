# Testnet deployment

`.github/workflows/testnet.yml` runs `run.mjs` on demand from the Actions tab for `main`. Before replacing `testnet.json`, it records the outgoing escrow address, token, demo order IDs and any recorded settlement transactions in the versioned `receipt-deployments.json` registry. The daily rent job renews registered demo records while they are live. It reports missing order state as a failure after checking the other entries. Demo registry entries have no time-based expiry. User-created orders can still be opened while their contract and order state are available, but the job only renews the listed demo orders. Each deployment run does the following:

1. Creates fresh testnet accounts and funds them with friendbot. A demo **USDC** asset is issued here; it is not Circle's.
2. Deploys the RSA verifier WASM, **PoW Engine** and **PoW Escrow**. It then registers the demo bank keys and three showcase keys (India e-invoice, Saudi ZATCA-style, P-256).
3. Simulates a `verify` on testnet for one document per scheme and records the CPU each one costs.
4. Runs four escrow orders:
   - SPEI, optimistic release.
   - SPEI, disputed with a valid receipt: released.
   - SPEI, disputed with a forged receipt: refused, then refunded.
   - UK Faster Payments, disputed with a valid response: released.
5. Deploys **PoW Mint**:
   - The mint contract becomes the only minter of `WMXN`, and the issuer account is locked.
   - Then the full cycle runs: bond posted, account opened (issuer and user both sign), deposit proven, wMXN minted, part redeemed, payout proven.
6. Gives contract instances and code at least 500,000 ledgers of remaining TTL. Each transaction
   covers one contract and includes only entries below the target.
7. Writes `testnet.json`. It holds only public data: addresses, contract IDs, key IDs and transaction hashes with Stellar Expert links. The workflow commits this file.

**Demo bank keys.** `demo-bank/*.pem` are throwaway RSA keys that play a Mexican receiving bank and a UK bank on testnet only. They are public on purpose, so the web demo can sign fresh receipts live. They have no value anywhere else. The real issuers would be each receiving bank's CEP certificate key and each UK bank's Open Banking signing key.

`bank.mjs` loads these PEM files and exits with an error if any key is missing instead of silently generating a replacement. To create missing demo keys intentionally, pass `--generate`:

```bash
node deploy/bank.mjs --generate                     # generate any missing default demo keys
node deploy/bank.mjs --generate mx-demo-banxico     # generate a specific key
```

Run locally (needs stellar-cli 30+, Node 22, built WASM): `npm ci --prefix deploy && node deploy/run.mjs`.
