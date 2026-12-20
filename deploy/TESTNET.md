# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-20T19:37:02.954Z**. Transaction links open the corresponding testnet records in Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CB6KUTP7MIPYQKF2HDTXASKO3YHW7N2HXCKKS25ZA7726KWOTMXN6LPT`](https://stellar.expert/explorer/testnet/contract/CB6KUTP7MIPYQKF2HDTXASKO3YHW7N2HXCKKS25ZA7726KWOTMXN6LPT) |
| verifier | [`CCA4TL2XM6OLL75EGXCTD23V76JDVIRXADLZ6BXQA4KRVKSMS76INWA6`](https://stellar.expert/explorer/testnet/contract/CCA4TL2XM6OLL75EGXCTD23V76JDVIRXADLZ6BXQA4KRVKSMS76INWA6) |
| engine | [`CD5LHSIZ2SAEYDJIOAM56EHLTO2HGIYGSSNKPI643YNTF6XPJKDIRJXO`](https://stellar.expert/explorer/testnet/contract/CD5LHSIZ2SAEYDJIOAM56EHLTO2HGIYGSSNKPI643YNTF6XPJKDIRJXO) |
| escrow | [`CCF2HURKIAX5TM3I7D7P5D4RJ74JL5WTSGSUKHYVWK2XQ3K23PVM7FJC`](https://stellar.expert/explorer/testnet/contract/CCF2HURKIAX5TM3I7D7P5D4RJ74JL5WTSGSUKHYVWK2XQ3K23PVM7FJC) |
| mint | [`CCECOBGNGIPA4BUO6QCZNV76RUT3SYQQZL5YCXEI54M4YBFV2C2QBNID`](https://stellar.expert/explorer/testnet/contract/CCECOBGNGIPA4BUO6QCZNV76RUT3SYQQZL5YCXEI54M4YBFV2C2QBNID) |
| wmxn_sac | [`CBYNYBCPNFYDWSN44PCLXZEOFH2V5VJ5TWATTVZ2DJJPK6PZQ6TSAEEN`](https://stellar.expert/explorer/testnet/contract/CBYNYBCPNFYDWSN44PCLXZEOFH2V5VJ5TWATTVZ2DJJPK6PZQ6TSAEEN) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,211,420 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,477,782 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,166,618 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,501,471 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,805,954 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_spei_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 2,463,741 | [ae3b93b8…](https://stellar.expert/explorer/testnet/tx/ae3b93b83342a72df2f485a20f78b0c4d37ec30f26d9b805b9cb093d21791f3a) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 2,391,101 | [a2a88ff8…](https://stellar.expert/explorer/testnet/tx/a2a88ff8ad169f92adbdb7db3ad958c1d81fa39e4d4f6fb9962844fd5925cb5b) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 2,395,183 | [a741c91e…](https://stellar.expert/explorer/testnet/tx/a741c91e2e6f8078e5ec8716b96c500513abc049fa2e5492e1e39384c9d8f70f) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 837,206 | [bebdeb0c…](https://stellar.expert/explorer/testnet/tx/bebdeb0ca1173b46fa44debf44e206459c51f2d02ef5f9671091cfc0d2cbadc7) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 943,017 | [a6f6e15d…](https://stellar.expert/explorer/testnet/tx/a6f6e15dc819a766450bb09510430ff91f5d21cd1827718cf2218763794798c8) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,151,265 | [d228bbb2…](https://stellar.expert/explorer/testnet/tx/d228bbb24ef762d2383bbc6576bfba01e1e6b9a6e8c9e9fc52ae06930a3745ab) |
| `take` | ok | 1,126,564 | [fe4abf2e…](https://stellar.expert/explorer/testnet/tx/fe4abf2ef8dfc747f7c6c27db2b025ee4b56fb39496f2355dc5358b89b0fc0f2) |
| `claim` | ok | 901,991 | [d8165887…](https://stellar.expert/explorer/testnet/tx/d8165887655b39af976ab77d94107fbb3b2f149a04ca486491c705f1a830fd33) |
| `finalize` | `{"tag":"Released"}` | 1,126,767 | [e06bf3cc…](https://stellar.expert/explorer/testnet/tx/e06bf3cc878ed30e8810f1554a51e1172be6f3b9a9a01fbf8b56d87883a38594) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,150,090 | [f55626f0…](https://stellar.expert/explorer/testnet/tx/f55626f0a75eb25b9873cccb7c6abcaa97e12747f3f6e7c328919e0758cbf57b) |
| `take` | ok | 1,126,564 | [2330c0a8…](https://stellar.expert/explorer/testnet/tx/2330c0a88c052a3d625f27315f423b52a0c222a39eccf1a9077d288ec0c63255) |
| `claim` | ok | 901,991 | [631b8fce…](https://stellar.expert/explorer/testnet/tx/631b8fcefd9bd6fec039c51012175fcf152f72f5e12ab3d6150dfa5032c05ebc) |
| `challenge` | ok | 1,132,341 | [e28cc024…](https://stellar.expert/explorer/testnet/tx/e28cc024b46bca5e7f7a0baa48be8a1c577e7a17fe30ba4954d1d37e98ae8cdc) |
| `prove` | ok | 28,870,810 | [fa0d7011…](https://stellar.expert/explorer/testnet/tx/fa0d70111489f82d046f4497249464b011a38d7305d629c48c7cd89e7b4579eb) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,150,090 | [9838f3e1…](https://stellar.expert/explorer/testnet/tx/9838f3e17e0e4eb575abf8345cd4e6490412e5aceb4fadd22fb0560542ddbf1e) |
| `take` | ok | 1,126,564 | [27c86dd8…](https://stellar.expert/explorer/testnet/tx/27c86dd83081ebb62a6fc92ae741f06d5520cc00bb79396f4c0f16baeb182226) |
| `claim` | ok | 901,991 | [ee8edd40…](https://stellar.expert/explorer/testnet/tx/ee8edd403bccaf29053aacce83fae7c24e95aecc585ed0c5dd3cefecfd92c4e2) |
| `challenge` | ok | 1,132,341 | [fc2ab703…](https://stellar.expert/explorer/testnet/tx/fc2ab703d921189a7457abc21047bfeb7418661589fd99a4094be60ec6ab8b9e) |
| `prove` | refused: `#105` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,126,357 | [fbe0048d…](https://stellar.expert/explorer/testnet/tx/fbe0048dd2b0fe3258e10a93c8faa03ed07fb3ef6ccae02e6b6b129d66c45b2d) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,150,090 | [522a5188…](https://stellar.expert/explorer/testnet/tx/522a51888c887062e97065a00c522230f528665a79c153ccd9e8dda649120141) |
| `take` | ok | 1,126,564 | [d9d7d398…](https://stellar.expert/explorer/testnet/tx/d9d7d398090b5da904d8280bfcecd5983bdd4a3a0b24dcd650eb98a8f90773df) |
| `claim` | ok | 901,991 | [60c42db9…](https://stellar.expert/explorer/testnet/tx/60c42db93ec420dd72ad76755750694324210bc5789fb31a11c48252e21a7e35) |
| `challenge` | ok | 1,132,341 | [a1c21bf1…](https://stellar.expert/explorer/testnet/tx/a1c21bf1a8eb8e9a0c1a0ae8a3190c1ba928eaf2a0da7117398fa6c232b86a07) |
| `prove` | ok | 50,484,369 | [94b93b03…](https://stellar.expert/explorer/testnet/tx/94b93b0393fc7c38544178553b7f66c7c39ccda33d512d0bd5de15c7a316c903) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 976,597 | [cb18b8fd…](https://stellar.expert/explorer/testnet/tx/cb18b8fdc4d13a8e1f26c3d50093c296c20ccaee5130aefb9ca3157dfea97ac1) |
| `open_account` | `"1"` | 1,822,350 | [22287940…](https://stellar.expert/explorer/testnet/tx/22287940a84204a695072c5348696fa0db144b1be0da5afbe181595f8606aaf9) |
| `mint` | `"150000"` | 29,307,637 | [62e30005…](https://stellar.expert/explorer/testnet/tx/62e300056e8910fd074703f59961885c70eb7cee6324631d30657af0fbbfd8e0) |
| `redeem` | `"1"` | 1,308,959 | [49136d13…](https://stellar.expert/explorer/testnet/tx/49136d136ec619f486fbfeb052744c24a0cb58299605ac04a085ca571f3ec6ff) |
| `prove_payout` | ok | 28,927,712 | [2e9b0e9d…](https://stellar.expert/explorer/testnet/tx/2e9b0e9d2e68ac9138e728efb8406841e375bb10ae536d5a43bef9e701d1cee6) |

### Rent paid ahead for the engine, its verifier, the escrow and the mint

| step | result | CPU | tx |
|---|---|---|---|
| `extend_engine_ttl` | `500000` |  | [0d64d2ac…](https://stellar.expert/explorer/testnet/tx/0d64d2ac1b13694eee53fac4f9c1c92c2b740c7d32c2a5e916e29c357d0f86a5) |
| `extend_verifier_ttl` | `500000` |  | [f8f60376…](https://stellar.expert/explorer/testnet/tx/f8f60376d9be837c456640930bfa64b9b2e4d18c9b48969f1b0a5917786cf89b) |
| `extend_escrow_ttl` | `"TTL already at least 500000"` |  |  |
| `extend_mint_ttl` | `"TTL already at least 500000"` |  |  |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
