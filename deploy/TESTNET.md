# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-20T10:46:25.864Z**. Transaction links open the corresponding testnet records in Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CB4VADRHZIQJJP4BTC45JJE7VYEXICC3YMNL4OYVZD5E4DJ7I2M5ZBN6`](https://stellar.expert/explorer/testnet/contract/CB4VADRHZIQJJP4BTC45JJE7VYEXICC3YMNL4OYVZD5E4DJ7I2M5ZBN6) |
| verifier | [`CCWI4FCP73DQRCA222BKWQYQZQLIOSZCC5IXXU25TUW7KI5KGSTXKC6G`](https://stellar.expert/explorer/testnet/contract/CCWI4FCP73DQRCA222BKWQYQZQLIOSZCC5IXXU25TUW7KI5KGSTXKC6G) |
| engine | [`CA75SJMLUFUSPP5AVWXK2FLMSWV7EOAMHKJ53WOTG5ZEJ55MD7WHCEIP`](https://stellar.expert/explorer/testnet/contract/CA75SJMLUFUSPP5AVWXK2FLMSWV7EOAMHKJ53WOTG5ZEJ55MD7WHCEIP) |
| escrow | [`CDNUCETWUFGPLTNVE7T74L322MOI2OMZRKULSHYFKJ5XY2X5W7SRIR3V`](https://stellar.expert/explorer/testnet/contract/CDNUCETWUFGPLTNVE7T74L322MOI2OMZRKULSHYFKJ5XY2X5W7SRIR3V) |
| mint | [`CBVLZDJB2XKKRZ3YH5TUZC5E734XJII4BTM7SY3QPQ5FC3HD6M4NZQXV`](https://stellar.expert/explorer/testnet/contract/CBVLZDJB2XKKRZ3YH5TUZC5E734XJII4BTM7SY3QPQ5FC3HD6M4NZQXV) |
| wmxn_sac | [`CCMDNLAHX74Q3QGMI7RVN7CHKNYAFTZJGV4F45HSY6IDXTQAZZTCVQHT`](https://stellar.expert/explorer/testnet/contract/CCMDNLAHX74Q3QGMI7RVN7CHKNYAFTZJGV4F45HSY6IDXTQAZZTCVQHT) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,217,422 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,477,558 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,166,098 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,501,471 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,805,954 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_spei_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 2,464,573 | [dd2e5d76…](https://stellar.expert/explorer/testnet/tx/dd2e5d76d609aeac4542da51e594a7eb10fe820ae47e21615276fc0fa058fc01) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 2,391,933 | [989df235…](https://stellar.expert/explorer/testnet/tx/989df235c58a9df40934496226a5b15d8c58a1a82c5e23d1bb6ff22037259d2e) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 2,396,015 | [32ca3458…](https://stellar.expert/explorer/testnet/tx/32ca345869c7a831a58c93c91f723186e9b3339e1cfb2a33012f8ab6ce862de9) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 837,206 | [ecc5ec0e…](https://stellar.expert/explorer/testnet/tx/ecc5ec0e9ad3df0360e5ec15a6dd77dca79806ce5a423947438648a709524ce5) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 943,017 | [61aaa72d…](https://stellar.expert/explorer/testnet/tx/61aaa72dadd541e3baa58d3dd582a9321cd16422e55bcc2c2000f1684cecf5f1) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,152,329 | [3c36fe6c…](https://stellar.expert/explorer/testnet/tx/3c36fe6cda0fbe690d2e9b330460cfbb754e42c1caebd1cdabfd74d55294ebb2) |
| `take` | ok | 1,126,564 | [88be167e…](https://stellar.expert/explorer/testnet/tx/88be167e0ec8a45eed4a38a3234fe29ede501d66a930edad21415c895b7f1588) |
| `claim` | ok | 901,991 | [23d637c1…](https://stellar.expert/explorer/testnet/tx/23d637c1030d1776ee99608e8b368c9abeeaee4dfadeb1b07582ef87dfdf02c9) |
| `finalize` | `{"tag":"Released"}` | 1,126,767 | [1eda6ed4…](https://stellar.expert/explorer/testnet/tx/1eda6ed4fb519509b74c1bf6b5d229008225c447db1dc55992b2ff044092eccb) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,150,090 | [0bfef3c8…](https://stellar.expert/explorer/testnet/tx/0bfef3c827c384539ab1a583b1276dbe57a556aca3758a7fb6a41aea820d84fa) |
| `take` | ok | 1,126,564 | [a47c4518…](https://stellar.expert/explorer/testnet/tx/a47c4518a1ca0bad38b459d58aa7fc985735084c559386a0c5076be6d8d7323d) |
| `claim` | ok | 901,991 | [596061f7…](https://stellar.expert/explorer/testnet/tx/596061f71a71c0d9a2e2b8dff7a1199309a0c70b2bcca58393cfdb5df6d9cdc3) |
| `challenge` | ok | 1,132,341 | [41b61ca7…](https://stellar.expert/explorer/testnet/tx/41b61ca742a1cf0c3b49ec6c1ca92a8ba72d1556897d008d3031a302dc569856) |
| `prove` | ok | 28,853,750 | [b6c04fad…](https://stellar.expert/explorer/testnet/tx/b6c04fad2559379d940977ff6f05593d9349dfd085bcbd6fc5b6a850c5dc206c) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,150,090 | [dacfa05a…](https://stellar.expert/explorer/testnet/tx/dacfa05a504d8f38ecf8a4ff697470d9a98358ac48f2a180693b677e69fde0aa) |
| `take` | ok | 1,126,564 | [40546ede…](https://stellar.expert/explorer/testnet/tx/40546ede64adbc9b618e8dea1697088fdd6cd03197fd001aad42cec937c8604b) |
| `claim` | ok | 901,991 | [d926367a…](https://stellar.expert/explorer/testnet/tx/d926367ab10de1a5d840553faf7773cb2506c6fdde62748e5c19bd63ff9ce2eb) |
| `challenge` | ok | 1,132,341 | [a5eaef99…](https://stellar.expert/explorer/testnet/tx/a5eaef9948208944ab6a52dc691bc5e49a2f45cd7e80f212d0a7148e84c5cae3) |
| `prove` | refused: `#105` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,126,357 | [840acfe3…](https://stellar.expert/explorer/testnet/tx/840acfe3cfbbe2ed4d5d7e0fb8b2aa7ba94b233696526c4661488b09153c4b90) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,150,090 | [dbc7d8b4…](https://stellar.expert/explorer/testnet/tx/dbc7d8b4d4fbc1b79567ab616a61747c8f3cfbd01ef599de5012799da50cbd4f) |
| `take` | ok | 1,126,564 | [c5d374fe…](https://stellar.expert/explorer/testnet/tx/c5d374fecc683661b6ec2719c8c02dcd1cc41b780a3b7633dda15e04767b5d3c) |
| `claim` | ok | 901,991 | [18c0344f…](https://stellar.expert/explorer/testnet/tx/18c0344f1eec0566de78ee5ed0ba07308a140d2c5cadb260d6fe1a5df10efe11) |
| `challenge` | ok | 1,132,341 | [b6974587…](https://stellar.expert/explorer/testnet/tx/b6974587e23b226306a0ab5136a748d385ca995098b3edeb14b4f34954e6793e) |
| `prove` | ok | 50,492,826 | [4ea73687…](https://stellar.expert/explorer/testnet/tx/4ea736878ec2fcdd3613c259449a746b82c283589f8081bbb0d505d37a649428) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 974,747 | [eee37459…](https://stellar.expert/explorer/testnet/tx/eee374592722eb0812fe002c33567289c4812a4d8b7e3646f872b221e40aff56) |
| `open_account` | `"1"` | 1,823,326 | [d166dcfa…](https://stellar.expert/explorer/testnet/tx/d166dcfac756d912ecaf7fbb7521b70bbd5821b65e7df82f202b23de724ff980) |
| `mint` | `"150000"` | 29,321,507 | [217c417d…](https://stellar.expert/explorer/testnet/tx/217c417de813e8f0647093d802db8f3675767ab785b5f24ee729fb35cd48faa5) |
| `redeem` | `"1"` | 1,303,437 | [ddadf72a…](https://stellar.expert/explorer/testnet/tx/ddadf72a31255bcb17439038e14a30712365e5676589cd80cf26533e7ac07bec) |
| `prove_payout` | ok | 28,954,498 | [01ca2e80…](https://stellar.expert/explorer/testnet/tx/01ca2e809aa470b1be0cd5198aee4caa1b0072f768f538be88af319a63e0c2d5) |

### Rent paid ahead for the engine, its verifier, the escrow and the mint

| step | result | CPU | tx |
|---|---|---|---|
| `extend_engine_ttl` | `500000` |  | [695ed62d…](https://stellar.expert/explorer/testnet/tx/695ed62d9e3ff659347102bd0121a2b062daefd4207798b999c7786af8cf4ebf) |
| `extend_verifier_ttl` | `500000` |  | [7a9b0c4a…](https://stellar.expert/explorer/testnet/tx/7a9b0c4a7b9c63caa79064bb19f6946ad3a82b6d0bca45751633d96033d12bbc) |
| `extend_escrow_ttl` | `"TTL already at least 500000"` |  |  |
| `extend_mint_ttl` | `"TTL already at least 500000"` |  |  |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
