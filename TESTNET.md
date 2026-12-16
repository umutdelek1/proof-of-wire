# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-16T13:42:38.581Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not Banxico or a UK bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CD5QUOOVXEW2RJ5TCAUJISPNFEEQIJGNXGOF5GBKSAMXUANF3SSRRLQK`](https://stellar.expert/explorer/testnet/contract/CD5QUOOVXEW2RJ5TCAUJISPNFEEQIJGNXGOF5GBKSAMXUANF3SSRRLQK) |
| verifier | [`CAOCJBPZEKGI7ZDDH3RZW6OLAMGCMTZSTRKIZUOEW7CKZ3VQOKHMDC2R`](https://stellar.expert/explorer/testnet/contract/CAOCJBPZEKGI7ZDDH3RZW6OLAMGCMTZSTRKIZUOEW7CKZ3VQOKHMDC2R) |
| engine | [`CBJ45CYEYEHDEAS7PZG2TIK72PS7E2C2GGKUBVLNQGC6QZ3F7QG5JOXO`](https://stellar.expert/explorer/testnet/contract/CBJ45CYEYEHDEAS7PZG2TIK72PS7E2C2GGKUBVLNQGC6QZ3F7QG5JOXO) |
| escrow | [`CBUYRT2TH2SHYNTJZZ3ARETNC7W3UBNJGJN6SSN2O6VSZW7Z3LNKONQ6`](https://stellar.expert/explorer/testnet/contract/CBUYRT2TH2SHYNTJZZ3ARETNC7W3UBNJGJN6SSN2O6VSZW7Z3LNKONQ6) |
| mint | [`CCAKEEK4HINAGKDKJEPX4KB3H66LQGPNHT32D5ZVJGZJYFQTR7N7LAD7`](https://stellar.expert/explorer/testnet/contract/CCAKEEK4HINAGKDKJEPX4KB3H66LQGPNHT32D5ZVJGZJYFQTR7N7LAD7) |
| wmxn_sac | [`CD2CO4FOLMGBHJIXM6SCPECMYWNXTGECMQA5VD7SYOZKLLVMU4ICWPLW`](https://stellar.expert/explorer/testnet/contract/CD2CO4FOLMGBHJIXM6SCPECMYWNXTGECMQA5VD7SYOZKLLVMU4ICWPLW) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,023,646 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,389,141 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,084,473 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,420,286 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,724,880 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 715,891 | [2fadd039…](https://stellar.expert/explorer/testnet/tx/2fadd0393ad89f142983679cef321d85c732be594432549dbb43dd3e38957ebd) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 712,610 | [5ba29c2d…](https://stellar.expert/explorer/testnet/tx/5ba29c2d2b58bd824597fe04feec59d481f43fef72403d5d719c3b9bfa3c6768) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 715,891 | [b67728c7…](https://stellar.expert/explorer/testnet/tx/b67728c7bbaca772c8899cee5c25a4f3b13536f062a02adda7c2fcecbcbf1ca4) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 671,139 | [de51145e…](https://stellar.expert/explorer/testnet/tx/de51145e4d1a7bf889039902082815dd360c2acc2134b0f39a2699593d56c51c) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 674,641 | [58a6e98f…](https://stellar.expert/explorer/testnet/tx/58a6e98f6b31150f3600e70783f914404580e8787cc4a096a139209ec44b421e) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,041,285 | [2c6b9f81…](https://stellar.expert/explorer/testnet/tx/2c6b9f81cd61d198b4f92843e3ac39be4af489b4c46c1e2f16da5860cb306093) |
| `take` | ok | 1,052,208 | [90142b3a…](https://stellar.expert/explorer/testnet/tx/90142b3a12253e5ee3cfbcf4a87001d0e2f268dc1217d003e173ee249a2e0f67) |
| `claim` | ok | 797,550 | [d0730ba8…](https://stellar.expert/explorer/testnet/tx/d0730ba8a2404a1b735ee492e33701135f3885646c4a51a2c5107b961179984c) |
| `finalize` | `{"tag":"Released"}` | 1,046,761 | [0c49546d…](https://stellar.expert/explorer/testnet/tx/0c49546d1af6f68d844e2ebef5f709ed450ed0098195035671a99ec267dde47b) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,042,396 | [80fde29e…](https://stellar.expert/explorer/testnet/tx/80fde29edb21e5777e6a4587dceb951ddb5b7993270dc47f51ffdb93b9f02908) |
| `take` | ok | 1,052,208 | [76673c7e…](https://stellar.expert/explorer/testnet/tx/76673c7eeaf42176418204936a9400bbdfa18bf6a04611d2f75b54791b93661b) |
| `claim` | ok | 797,550 | [458af9e8…](https://stellar.expert/explorer/testnet/tx/458af9e81f3d5ba983f6bbf07a95ccb6aeaadabb55f8577b5fbafd2ccb321d9f) |
| `challenge` | ok | 1,054,046 | [f6d05ae6…](https://stellar.expert/explorer/testnet/tx/f6d05ae662efc0802e7d88b5d9f25c0c6700dc76a0bb893cea6a1e1a72e352d3) |
| `prove` | ok | 28,535,070 | [ff8f45c8…](https://stellar.expert/explorer/testnet/tx/ff8f45c80962dfcc05aa8882e074e417083a7edec14f1ef9d9d45776cfd20822) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,042,396 | [9ac4e0c9…](https://stellar.expert/explorer/testnet/tx/9ac4e0c9f5a47ba11490c49794e3e4bc5e4d2053cfb6201c9fe926f4ba89e181) |
| `take` | ok | 1,052,208 | [f5c0c0be…](https://stellar.expert/explorer/testnet/tx/f5c0c0be48effa84220d97e36cb0c107e49ab5f8f30effee1e1b19ecb4130328) |
| `claim` | ok | 797,550 | [2548ba69…](https://stellar.expert/explorer/testnet/tx/2548ba6928001243e66d965c686ca57a2e3cf8f467441ae0e2b705f8be0e6566) |
| `challenge` | ok | 1,054,046 | [7912fd2b…](https://stellar.expert/explorer/testnet/tx/7912fd2b5a22e12be46ea4ffb28a3eca07dde03df391d39945c0680953bd74e5) |
| `prove` | refused: `BadSignature` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,048,358 | [03d0155c…](https://stellar.expert/explorer/testnet/tx/03d0155c37697d7242b88e8e07634b986e791b7ea62f022cbb9bb45fe4d9ca9a) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,042,396 | [358eef49…](https://stellar.expert/explorer/testnet/tx/358eef496d9fcfd12b53a141bbddd3cd48b772248e57c9bab36840e69488944b) |
| `take` | ok | 1,052,208 | [662e050e…](https://stellar.expert/explorer/testnet/tx/662e050edd8d8f6dd43b05a4636cdb47bb323240d3317e7856587dfcb40b10d7) |
| `claim` | ok | 797,550 | [f7721fef…](https://stellar.expert/explorer/testnet/tx/f7721fef1b7b2280d1d765fa789c11686c53dc4a1fb1a2e2e23c7f01cd7f7b80) |
| `challenge` | ok | 1,054,046 | [46ad459b…](https://stellar.expert/explorer/testnet/tx/46ad459b074fa648956de7d65def9051b4e4db6e1aa7c21519bd09f4fbdbbfb8) |
| `prove` | ok | 50,402,333 | [722ccd49…](https://stellar.expert/explorer/testnet/tx/722ccd496024579d927ab2899adfed287a493763d05b76d94ba639ba583685c3) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 896,011 | [b09a255d…](https://stellar.expert/explorer/testnet/tx/b09a255db4a81e1c8ced1cedabcd7d14dd8a2632108ad00b751c75a7f24ac00a) |
| `open_account` | `"1"` | 1,750,569 | [2e4f868a…](https://stellar.expert/explorer/testnet/tx/2e4f868a64e3a4b33a25ec24c6beccc0865e2e54d5b06df5c2a2496dad8aa21e) |
| `mint` | `"150000"` | 29,120,484 | [249c6cf0…](https://stellar.expert/explorer/testnet/tx/249c6cf000f0cc27af2fd6f2bc123b3c4eb7d6ba69143f639c2b53a1c1cb7fc0) |
| `redeem` | `"1"` | 1,239,097 | [de3fd7f5…](https://stellar.expert/explorer/testnet/tx/de3fd7f551f33bf3e53b2f9c35e5692319855e025763a9ebf887381a1eddacd9) |
| `prove_payout` | ok | 28,683,210 | [79ce82a0…](https://stellar.expert/explorer/testnet/tx/79ce82a072509a103390a77ed4aeb78195c5b1c41977a5ad2dca998075087d32) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
