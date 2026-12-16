# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-16T14:01:20.038Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not Banxico or a UK bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CB3EOT5WUBBOXVTGXUF2HLGGBP6WLNNOPCGRWNK7UHWH6EJ7X5QUCMZA`](https://stellar.expert/explorer/testnet/contract/CB3EOT5WUBBOXVTGXUF2HLGGBP6WLNNOPCGRWNK7UHWH6EJ7X5QUCMZA) |
| verifier | [`CDI7O3N53BTGRFBU4ZFCZPXLDAVWAWO5VRUUODUWUFHE4ZQ7KK4HAK42`](https://stellar.expert/explorer/testnet/contract/CDI7O3N53BTGRFBU4ZFCZPXLDAVWAWO5VRUUODUWUFHE4ZQ7KK4HAK42) |
| engine | [`CAGASZALZTXDXRHFRSMCL3UJ43C2C3LMCPPATNQ74FT7LSAL2NSSHFIZ`](https://stellar.expert/explorer/testnet/contract/CAGASZALZTXDXRHFRSMCL3UJ43C2C3LMCPPATNQ74FT7LSAL2NSSHFIZ) |
| escrow | [`CAMTBEK2DHHPEN5LYMBCVWDVSQTUQX26KZ3UTFFLP5JDKGZQGIEHW3OH`](https://stellar.expert/explorer/testnet/contract/CAMTBEK2DHHPEN5LYMBCVWDVSQTUQX26KZ3UTFFLP5JDKGZQGIEHW3OH) |
| mint | [`CB5ZQC7S6RTY2R4ZYTESBLL5KRY63CCW4SBBSMUHXBHSIAEKF2UM4S5K`](https://stellar.expert/explorer/testnet/contract/CB5ZQC7S6RTY2R4ZYTESBLL5KRY63CCW4SBBSMUHXBHSIAEKF2UM4S5K) |
| wmxn_sac | [`CCGLH5O65JYI6OPI2QAIPZBUOAZDVAYSVHKLZ64SRDTHI5EE4DLO772U`](https://stellar.expert/explorer/testnet/contract/CCGLH5O65JYI6OPI2QAIPZBUOAZDVAYSVHKLZ64SRDTHI5EE4DLO772U) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,042,103 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,388,621 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,083,953 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,420,286 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,724,880 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 715,891 | [d3099d96…](https://stellar.expert/explorer/testnet/tx/d3099d966c297f2355e57dca862d48138b917a7dbb3630ed3786a8c0108dc09c) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 712,610 | [044f080b…](https://stellar.expert/explorer/testnet/tx/044f080b1ea4ae21b69c3f61c4a7653fd395f65dd6690a11007a0fe36d90106a) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 715,891 | [e6f132cc…](https://stellar.expert/explorer/testnet/tx/e6f132cc35ff40271040cb668614ae8c31feae26aee1e2c87844d4ee5acbf044) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 671,139 | [3de1142a…](https://stellar.expert/explorer/testnet/tx/3de1142aeccf4fb2e8fef7a9c97dd93c414986434ed642fefcd190de8ee19874) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 674,641 | [0d6af44e…](https://stellar.expert/explorer/testnet/tx/0d6af44e9207c06ab33c0630b56a3ce4a174e8c8f0ae3b45d9448cc4e1dad0c4) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,040,221 | [5cf66ad2…](https://stellar.expert/explorer/testnet/tx/5cf66ad26a0798a01f0278dccab1a8b9a6a149efd3461426c83d61b61b2efbe4) |
| `take` | ok | 1,052,208 | [d90b21bb…](https://stellar.expert/explorer/testnet/tx/d90b21bbce26b2a5284e1d7da4b6e3ec7d6d90bb28bb43c25880f82ef402df45) |
| `claim` | ok | 797,550 | [e250b9b7…](https://stellar.expert/explorer/testnet/tx/e250b9b7d810db239e312981446bf36430b649d786b1eb95e800cec1cf4e8b75) |
| `finalize` | `{"tag":"Released"}` | 1,046,761 | [dac16009…](https://stellar.expert/explorer/testnet/tx/dac1600998141d46ff5e620bded9c931b42e29eee5db93e2f9f10144342ec50c) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,042,396 | [50070c7b…](https://stellar.expert/explorer/testnet/tx/50070c7b47ca52e99afe9305199158a9cd0b2754684a3b85a7b4fad4642aeee5) |
| `take` | ok | 1,052,208 | [f2da8189…](https://stellar.expert/explorer/testnet/tx/f2da8189369a4ba154d96662c6e33d3a64163333be1f4401f10eafc78c5fb65b) |
| `claim` | ok | 797,550 | [da7d9dfe…](https://stellar.expert/explorer/testnet/tx/da7d9dfe849df759c2429a276a873f960acc26aaf25fcc33136204931064c83c) |
| `challenge` | ok | 1,054,046 | [9ea206ae…](https://stellar.expert/explorer/testnet/tx/9ea206ae5b1a4f5f40cb5c56e4af99b4048baca97e9be13cb8f7c1bc71f4cabe) |
| `prove` | ok | 28,525,367 | [b0df1a2b…](https://stellar.expert/explorer/testnet/tx/b0df1a2bec63dd62bf6dc380c7504b8c57f8f249ea60f0473aa50d15ca127f15) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,042,396 | [06699f9c…](https://stellar.expert/explorer/testnet/tx/06699f9c37b91fafff521220ff8bf5c18d0d66f70342e91f57214c6ca414e5f3) |
| `take` | ok | 1,052,208 | [bf2f0dc2…](https://stellar.expert/explorer/testnet/tx/bf2f0dc24768090431c06e9a0c174d1a4eb5c94e4c99373dc3d0db4367a7e21d) |
| `claim` | ok | 797,550 | [fbf9c455…](https://stellar.expert/explorer/testnet/tx/fbf9c4551ed2d688df688ea8c5f8a8aca7fe4993d0029f9f7fa993c1e2b8fa70) |
| `challenge` | ok | 1,054,046 | [1fdc6c73…](https://stellar.expert/explorer/testnet/tx/1fdc6c73a47e8a6034dc008ba4fc3b0e505f71b0d37c28f19d3666cdf76a1abd) |
| `prove` | refused: `BadSignature` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,048,358 | [6ce0fd36…](https://stellar.expert/explorer/testnet/tx/6ce0fd365c4d34be63beee9c7ae629a1b6e61b860d6aba88c126579f8ca9034b) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,042,396 | [b164f9ca…](https://stellar.expert/explorer/testnet/tx/b164f9caf393d9ad2e929b8d8e680ae9687935ebd8526b5e24ab4730bdda9653) |
| `take` | ok | 1,052,208 | [b02c1fc1…](https://stellar.expert/explorer/testnet/tx/b02c1fc115f9855a70106b1397f58d694c2bfef0d7f92bfe5aa6201ffc7388de) |
| `claim` | ok | 797,550 | [287f4e7e…](https://stellar.expert/explorer/testnet/tx/287f4e7ee467443c9a56046236be7ec1b5d898d7dc43c00f52c36a3b7b8cd72d) |
| `challenge` | ok | 1,054,046 | [8b5b7c39…](https://stellar.expert/explorer/testnet/tx/8b5b7c39f0a37630d429c89f36f31a712557dab67ddfb88c980d4a17f6288f01) |
| `prove` | ok | 50,406,903 | [8bd285f0…](https://stellar.expert/explorer/testnet/tx/8bd285f0eaf513dacdf48008c050eefbea7f01816d8784560edb951f6ae9c125) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 897,863 | [e90c12cf…](https://stellar.expert/explorer/testnet/tx/e90c12cfc147eb264ef326c6cc648341123845195e0d9c5945f34952c71712ad) |
| `open_account` | `"1"` | 1,750,571 | [f6888c3e…](https://stellar.expert/explorer/testnet/tx/f6888c3eb48fc3d285227140fd8b3d6505be634d48d563be5c1d7bb746892adc) |
| `mint` | `"150000"` | 29,126,524 | [775de440…](https://stellar.expert/explorer/testnet/tx/775de44047da1a49d96e0d7d84e4349c42b8ee420d6ac3dcaf8a9d837e48c4df) |
| `redeem` | `"1"` | 1,240,679 | [7e3587c9…](https://stellar.expert/explorer/testnet/tx/7e3587c994a5f4a00bf070c023276761e4d235221b1264f3966dfd557d287bd6) |
| `prove_payout` | ok | 28,684,549 | [bdfa8e78…](https://stellar.expert/explorer/testnet/tx/bdfa8e78b5639ca8d3bb05a6ff668c048084178543da04617e39af4554f1ea9b) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
