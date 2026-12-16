# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-16T07:13:55.298Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not Banxico or a UK bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CBC36LT75R7KFD2GL3S3RHQW6V42LDSIU3X6UEQBE4CSEHDAFFCNIMSJ`](https://stellar.expert/explorer/testnet/contract/CBC36LT75R7KFD2GL3S3RHQW6V42LDSIU3X6UEQBE4CSEHDAFFCNIMSJ) |
| verifier | [`CDHXWHN2S2ENHQS7A7QWMOUYD6GMTQ2INKM4RW5AJENCFVIGYD5L2CC3`](https://stellar.expert/explorer/testnet/contract/CDHXWHN2S2ENHQS7A7QWMOUYD6GMTQ2INKM4RW5AJENCFVIGYD5L2CC3) |
| engine | [`CDBQ3JQID5AHBIL4VOI3S2SEQQY5UFQIUARU2QOWW2BD4XUFUKOZYF5I`](https://stellar.expert/explorer/testnet/contract/CDBQ3JQID5AHBIL4VOI3S2SEQQY5UFQIUARU2QOWW2BD4XUFUKOZYF5I) |
| escrow | [`CDRD33G4CMPTXCXBGJEMRRVOBFFAALTHGDUKAQZT2OIJZRUMTEYQ4BPO`](https://stellar.expert/explorer/testnet/contract/CDRD33G4CMPTXCXBGJEMRRVOBFFAALTHGDUKAQZT2OIJZRUMTEYQ4BPO) |
| mint | [`CBG5G6X6J3MX6FS5GPKMMSFH523HIUKX6GM6D22ZFCHYE6UEJ3HTVN2Y`](https://stellar.expert/explorer/testnet/contract/CBG5G6X6J3MX6FS5GPKMMSFH523HIUKX6GM6D22ZFCHYE6UEJ3HTVN2Y) |
| wmxn_sac | [`CBMVCGFU5EPZBFGR4CL6HQERI7RBDYXJGE3MMVMF3BZJD2VCTQXAYFMN`](https://stellar.expert/explorer/testnet/contract/CBMVCGFU5EPZBFGR4CL6HQERI7RBDYXJGE3MMVMF3BZJD2VCTQXAYFMN) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO |  |
| UK · Open Banking (PS256) | yes | GB_OB |  |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP |  |
| SA_ZATCA (ES256K) | yes | SA_ZATCA |  |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 |  |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` |  | [32beeee5…](https://stellar.expert/explorer/testnet/tx/32beeee55b3e8150e8c99f90ddd86a352cabab2caa28b620052b205f327774d4) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` |  | [7b3a7c20…](https://stellar.expert/explorer/testnet/tx/7b3a7c207531af7d91bf206646732a7cbb94c2a99c1b08498f4fd320268598b4) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` |  | [6a945820…](https://stellar.expert/explorer/testnet/tx/6a9458201cb9756ce62f71f4ac57126642dbabff2aff189fcbe98f292b7e9775) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` |  | [70a7c3e0…](https://stellar.expert/explorer/testnet/tx/70a7c3e019a548ccb9890be21576808a173d25622d82df779eed1e83857e66f1) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` |  | [2137969c…](https://stellar.expert/explorer/testnet/tx/2137969c01cd6a2fedb2f36b632856453e42407baf4b09a6d5d28514983f645d) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` |  | [c93fd4da…](https://stellar.expert/explorer/testnet/tx/c93fd4da440e4d739856dbf84ed5637464e6b0cc935adfa170de48aa96aa44e2) |
| `take` | ok |  | [e15d8c17…](https://stellar.expert/explorer/testnet/tx/e15d8c17123f8790242424588ae8909064eb4c1a2e11faf15786cf3299dbf239) |
| `claim` | ok |  | [8fb824bd…](https://stellar.expert/explorer/testnet/tx/8fb824bdc106d49732d987565ebc474d0bebb1134469bbe28424a58e8d7b68e5) |
| `finalize` | `{"tag":"Released"}` |  | [0fb09a35…](https://stellar.expert/explorer/testnet/tx/0fb09a356f41ce1e7d8a5b121b5a5016ea7053b814ee475c13cf05e36984d0fe) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` |  | [3d183d04…](https://stellar.expert/explorer/testnet/tx/3d183d047dc4e8a3f0313cd7142de3ebde6667eda8792e18cbfe50bacb39163c) |
| `take` | ok |  | [84eabf27…](https://stellar.expert/explorer/testnet/tx/84eabf27bf557fa2107b9ffa2b4605d0b5195eff6698b43dd1b80515713fa388) |
| `claim` | ok |  | [eea15883…](https://stellar.expert/explorer/testnet/tx/eea1588366731acd9fb47e24cdb863d375e3f4f751f9f8bc471d7cb4cca3e969) |
| `challenge` | ok |  | [b8ccc9b8…](https://stellar.expert/explorer/testnet/tx/b8ccc9b8d21f3541374917471831e0f044f8616784709d42ffc6143de9cdbc7c) |
| `prove` | ok |  | [e8b28569…](https://stellar.expert/explorer/testnet/tx/e8b28569534236e8102ec9bfdece0bab263d334b5d0017472ceac7bf01ef46dc) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` |  | [c0cbc443…](https://stellar.expert/explorer/testnet/tx/c0cbc443ded1d22ec82e8383e28dc4d596bf87932e1ee0aca69c48d2a5a87154) |
| `take` | ok |  | [5150ad6c…](https://stellar.expert/explorer/testnet/tx/5150ad6cee36ddeee8322adae21eef04cc26d47d52866c844722d50110ef3fda) |
| `claim` | ok |  | [236fe9ef…](https://stellar.expert/explorer/testnet/tx/236fe9ef38102e3dca2923ef2b8d4f6baeb17e615d9d2c4d77966d5bdc02dde4) |
| `challenge` | ok |  | [8eba843a…](https://stellar.expert/explorer/testnet/tx/8eba843a28adcf82dbc77cd8a6debad7e6c0b16996c4d17fd78e5a7ce3af0178) |
| `prove` | refused: `BadSignature` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` |  | [b82f47ec…](https://stellar.expert/explorer/testnet/tx/b82f47ec1b7e6b6cf812dc6ac0b1d5cfdbf21e9b74131f8cde0c94f3d3f79aa4) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` |  | [c52cd1bf…](https://stellar.expert/explorer/testnet/tx/c52cd1bf8413b3d4e7cbe7d9769a80c3b7517a5731fa8e0a56823fc7f1720275) |
| `take` | ok |  | [8ed3552c…](https://stellar.expert/explorer/testnet/tx/8ed3552ce5f2b354f220cc9477d7b08310320fc5e013b6e5e0d80ab0fd62a483) |
| `claim` | ok |  | [7a8e9c0d…](https://stellar.expert/explorer/testnet/tx/7a8e9c0d695e5e7144a3558cf409b6d7323f8ba5b8412fa296265ce0451430b1) |
| `challenge` | ok |  | [26767874…](https://stellar.expert/explorer/testnet/tx/26767874c17a546abab02a41ea4fb1c1d6a1708eb2882a6f5b2c4ed9f860fe6e) |
| `prove` | ok |  | [a2298d9a…](https://stellar.expert/explorer/testnet/tx/a2298d9a7c68d39fb59e5dab37b81b77aefda2a09fa262b2d5df891c433881e5) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok |  | [3ce52be8…](https://stellar.expert/explorer/testnet/tx/3ce52be83e3d4eeecca12b5811a534f247738709a9037b0ff7a10860e8af7d8e) |
| `open_account` | `"1"` |  | [f102e72f…](https://stellar.expert/explorer/testnet/tx/f102e72f48878e02ec47d1ce838d2985e15e26d3f3a2bd04d1fac941dfc15b46) |
| `mint` | `"150000"` |  | [ef242b8b…](https://stellar.expert/explorer/testnet/tx/ef242b8b919c684e74f4b6806e32434c4dffd6b40e02313124bd372e63882b5a) |
| `redeem` | `"1"` |  | [f70fcfef…](https://stellar.expert/explorer/testnet/tx/f70fcfef699f1086eb50caba92e6fa84e9a7bc04903ed9aa966f60c34664cf62) |
| `prove_payout` | ok |  | [c61ed64d…](https://stellar.expert/explorer/testnet/tx/c61ed64dc4a1359cd00bfc4cb274f4015089f51c86c5c4b6cb51263cf33e7ab2) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
