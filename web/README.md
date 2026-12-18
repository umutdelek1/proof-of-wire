# Proof of Wire: web demo

https://proof-of-wire.vercel.app/ (also at https://umutdelek1.github.io/proof-of-wire/)

Vercel builds it from `main`. The GitHub Pages copy is built by `.github/workflows/pages.yml`, which also
runs the browser tests on testnet.

Vite + TypeScript + lit-html, styled with the kit in [`design/`](../design). No backend: the page
talks to Stellar testnet directly.

| Screen | What it does |
|---|---|
| **Orders** | The first page shows four receipts a buyer might bring, real, half paid, paid by a stranger or edited, and who gets the USDC; PoW Engine on testnet checks the signature. **Watch a dispute** plays one order by itself. Opens PoW Escrow orders on the SPEI or UK rail and walks them: take, pay, claim, confirm or challenge, prove, finalize. The four orders recorded by `deploy/run.mjs` are there to read. Every order has a link (`#/order/<number>`): whoever opens it sees the order as the contracts have it. |
| **Mint** | Deploys your own PoW Mint from the WASM already on testnet, with its admin key in your browser. Mint against a deposit, try four ways to cheat, redeem, prove the payout. |
| **Engine** | Verifies one document per signature scheme, and the same document with one bit flipped. Below it: the key registry read live from the contract, and the code of [`examples/bank-approval`](../examples/bank-approval) to copy. |

In English and Spanish (`?lang=es`, the switch in the header, or the browser's language). `src/es.ts` holds the Spanish; `npm test` fails if a sentence has none.

## What is real and what is not
- **Real:** every contract call, signature check and transaction. Contract IDs come from [`deploy/testnet.json`](../deploy/testnet.json) at build time.
- **Synthetic:** the bank. `src/bank.ts` is `deploy/bank.mjs` ported to WebCrypto; it signs with the public test keys in `deploy/demo-bank/`. `npm test` checks that both produce the same bytes.
- **Demo tokens:** "USDC" is a test asset issued in your browser, not Circle's.
- **Refusals** are the contract's own answer from a testnet simulation, so a refused proof sends no transaction.
- Demo account keys sit in this browser's `localStorage`. They only ever hold testnet funds.
- The challenge and reveal windows are 60 and 90 seconds, so a dispute fits in a demo.

## Run it
```bash
npm ci --ignore-scripts
npm run dev        # http://localhost:5173
npm test           # demo bank vs deploy/bank.mjs, the Spanish text, and retries
npm run build
npm run e2e        # Playwright on real testnet, about 12 minutes
```

`src/contracts/` is generated; after changing a contract, run for each of engine, escrow and mint:
```bash
stellar contract build --package pow_escrow
stellar contract bindings typescript --wasm target/wasm32v1-none/release/pow_escrow.wasm --output-dir /tmp/escrow --overwrite
cp /tmp/escrow/src/index.ts web/src/contracts/escrow/index.ts
```

The wallet tests use a stand-in that speaks the Varial extension's message protocol, not the extension itself.
