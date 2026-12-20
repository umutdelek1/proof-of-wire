# Notes for AI agents and new contributors

Read this before changing the repository. The [README](README.md) says what Proof of Wire is for,
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) lists every function and error, and [`SECURITY.md`](SECURITY.md) lists
what is known to be unsafe and accepted.

## What this is, in five lines

- Soroban contracts on **Stellar testnet** that release USDC when a bank-signed payment record proves a fiat payment.
- Rails: Mexico's SPEI (the CEP receipt, RSA PKCS#1 v1.5 with SHA-512) and UK Faster Payments (an Open Banking signed JSON response, PS256).
- **PoW Engine** checks signatures against a registry of bank keys. **PoW Escrow** and **PoW Mint** read the document and decide.
- The **Trustless Work adapter** puts the same check in the approver, release and dispute roles of a Trustless Work escrow.
- Status: testnet only, synthetic banks, test tokens, not audited. Never describe it as ready for real funds.

## Facts and where they live

| Fact | Source of truth |
|---|---|
| Deployed contract addresses | [`deploy/testnet.json`](deploy/testnet.json); older deployments in [`deploy/receipt-deployments.json`](deploy/receipt-deployments.json) |
| Recorded testnet transactions | [`deploy/TESTNET.md`](deploy/TESTNET.md), [`adapters/trustless-work/TESTNET.md`](adapters/trustless-work/TESTNET.md), [`examples/shared-registry/TESTNET.md`](examples/shared-registry/TESTNET.md) |
| Adapter deployments | [`adapters/trustless-work/testnet.json`](adapters/trustless-work/testnet.json), V2 canary in [`experiments/pacto-v2/testnet-canary.json`](experiments/pacto-v2/testnet-canary.json) |
| Test counts | `cargo test --release`; the README's evidence table is checked against the code |
| Live site | <https://proof-of-wire.vercel.app/> and the mirror <https://umutdelek1.github.io/proof-of-wire/>; a summary for language models at `/llms.txt` |

## Commands

```bash
cargo test --release                    # all Rust tests; use --release, as ci does
cargo test --release -p pow_escrow o06  # one test, by the id its name starts with
py -3 tools/check_docs.py               # documents against code (python3 outside Windows)
py -3 tools/mutants.py --check          # the planted bugs still apply
node --test tools/receipt-orders.test.mjs
cd web && npm ci --ignore-scripts && npm run check && npm test && npm run build
```

On Windows with the GNU toolchain a debug test build can fail to link, so always pass `--release`. The adapter tests
marked `#[ignore]` need `TW_WASM`, a build of Trustless Work's escrow; the `trustless-work` workflow provides it.

## Rules that keep the repository honest

1. **Documents are tested.** `tools/check_docs.py` fails ci when a document names a test, file, anchor or contract
   address that does not exist, or a count that is wrong. After adding or removing a test, update the counts in
   `README.md`, the crate's README and the figures in `web/src/views/home.ts`.
2. **Tests carry ids.** Test names start with a letter and two digits (`o06`, `m03`, `k15`, `t15`). The README's tables
   cite those ids, so do not rename a test without updating them.
3. **Deployed contracts are not upgradable.** Changing contract code does not change testnet. Only the `testnet`
   workflow, dispatched from `main`, deploys; it rewrites `deploy/testnet.json`, `deploy/TESTNET.md` and the README blocks
   between `<!-- testnet:... -->` markers. Do not edit those blocks by hand.
4. **Old receipts must keep working.** `deploy/receipt-deployments.json` lists earlier deployments so their public
   receipt links still resolve, and the daily `keep-alive` workflow pays their rent.
5. **The demo keys are public on purpose.** The private keys in `deploy/demo-bank` play banks on testnet. No other
   secret belongs in the repository, and no real CEP or bank record: [`docs/CEP-LOCAL.md`](docs/CEP-LOCAL.md) checks
   real ones locally without saving them.
6. **Every sentence on the site has a Spanish version.** Text passed to `t()` or `m()` needs an entry in
   `web/src/es.ts`; `web/test/i18n.test.ts` fails otherwise.
7. **Claims stay modest.** Synthetic tests are not bank evidence, AI review is not an audit, and a test count is not
   readiness for real funds.

## Workflows

| Workflow | Runs | Does |
|---|---|---|
| `ci` (`ci.yml`) | every push and pull request | verifier rebuild and byte comparison, fresh vectors, Rust tests, OpenSSL comparison, offline CEP checks, document and mutant checks, WASM build, web type check, unit tests and build |
| `web` (`pages.yml`) | push to `main` touching the site, and after `testnet` | unit tests, browser tests on testnet, then the GitHub Pages mirror |
| `trustless-work` | changes to the adapter, engine, verifier or Pacto experiment; manual | adapter tests against Trustless Work's real escrow WASM; optionally records testnet escrows |
| `keep-alive` | daily | extends testnet rent for every contract, key and recorded order the site links to |
| `testnet` | manual, from `main` | deploys a fresh copy and replays the recorded flows |
| `shared-registry` | manual | the three-person registry example on testnet |
| `daily` | daily, 19 to 31 December | browser tests against the published site |

## Layout

The [repository map](README.md#repository-map) in the README lists every folder. Work that does not belong to the
submitted product sits in [`experiments/`](experiments).
