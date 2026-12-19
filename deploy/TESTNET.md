# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-19T20:29:33.295Z**. Transaction links open the corresponding testnet records in Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CANZY4ACEEOGONWCHJ7JSBXS636AYXK5L5PJ5WAA7OB6ZXRXTYLF5W3D`](https://stellar.expert/explorer/testnet/contract/CANZY4ACEEOGONWCHJ7JSBXS636AYXK5L5PJ5WAA7OB6ZXRXTYLF5W3D) |
| verifier | [`CA2NUWJ35RXVMODKQTCM53OMXYYUC5ARFYNL4NJNYVBP2SHWXWZUOSHI`](https://stellar.expert/explorer/testnet/contract/CA2NUWJ35RXVMODKQTCM53OMXYYUC5ARFYNL4NJNYVBP2SHWXWZUOSHI) |
| engine | [`CAAPIH2CMFG2K3WIFKRIRDY4BECES57UHK74E62UARC64H43LDZQ5NMA`](https://stellar.expert/explorer/testnet/contract/CAAPIH2CMFG2K3WIFKRIRDY4BECES57UHK74E62UARC64H43LDZQ5NMA) |
| escrow | [`CDUYMP52FA277JX2NP6MTQERAVXSB7Q5LD7PKERKO7LMPCEG2M23BEDA`](https://stellar.expert/explorer/testnet/contract/CDUYMP52FA277JX2NP6MTQERAVXSB7Q5LD7PKERKO7LMPCEG2M23BEDA) |
| mint | [`CDNGIFE2O2MXAFD4XKGIFV6IHSGMDBYXPTMPZV2Z63F2JQAQKGVAN7OL`](https://stellar.expert/explorer/testnet/contract/CDNGIFE2O2MXAFD4XKGIFV6IHSGMDBYXPTMPZV2Z63F2JQAQKGVAN7OL) |
| wmxn_sac | [`CB65GTQTB6425ETRSLEVVVHIAERRHUAD3KGJWM6PPVT32ZKINRIXA3GO`](https://stellar.expert/explorer/testnet/contract/CB65GTQTB6425ETRSLEVVVHIAERRHUAD3KGJWM6PPVT32ZKINRIXA3GO) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,077,610 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,430,921 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,119,755 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,456,392 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,760,878 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 2,334,063 | [bf473799…](https://stellar.expert/explorer/testnet/tx/bf47379949ad6d4c97b2503deae6d1408b77ff33276306338ac35abe761ee239) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 2,329,981 | [7b3d0985…](https://stellar.expert/explorer/testnet/tx/7b3d0985de4577290d75bb0b9ad38aa9cd1c31655d4ff55b984ad3e8b03ad620) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 2,334,063 | [7e21c15f…](https://stellar.expert/explorer/testnet/tx/7e21c15f56887ce6edb141bd64be73d60767fc76e10604c317fb5d0299768a0e) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 778,721 | [96875c8b…](https://stellar.expert/explorer/testnet/tx/96875c8b47dc606f05574a28c1ad10e64eb8405967e496ed5d2c50df9a7f24e2) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 890,040 | [ed7b36d1…](https://stellar.expert/explorer/testnet/tx/ed7b36d197e11da229c5c24f2580736018f6cb0e8c6a7e3dc63483ccc1618876) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,151,255 | [3a539f37…](https://stellar.expert/explorer/testnet/tx/3a539f37a03c2b4041595fe8cb85892c62bc0fb139860c7da9296cb268106d84) |
| `take` | ok | 1,126,554 | [10ccafc2…](https://stellar.expert/explorer/testnet/tx/10ccafc2bacdc60eb76972c9239a09e2ae9307f4c56548886971eca4e7c4c9d9) |
| `claim` | ok | 901,981 | [7645e15a…](https://stellar.expert/explorer/testnet/tx/7645e15a62de2f3915ecf0ca96b3de5fb702331270f83278920bfce4f1eef9fd) |
| `finalize` | `{"tag":"Released"}` | 1,126,757 | [322c586e…](https://stellar.expert/explorer/testnet/tx/322c586ee4dffe64232b1cbca97ab344f7b7f8f8b8c4769ce7bb50fd7ece1a52) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,150,080 | [a9dd0b09…](https://stellar.expert/explorer/testnet/tx/a9dd0b0925109ebb1b7288886728e929ea343007f58b1e980d0cd7a4a08e34b8) |
| `take` | ok | 1,126,554 | [1df23d5e…](https://stellar.expert/explorer/testnet/tx/1df23d5e6a1a96a9d343d2d3c0c6737c2b7c4406a574d4f155424b92ad9ac9d7) |
| `claim` | ok | 901,981 | [eec69f0a…](https://stellar.expert/explorer/testnet/tx/eec69f0a3e720667955c00ff6bc6148266801c63fb084e0e3a3e85927d913ec4) |
| `challenge` | ok | 1,132,331 | [a6aa84f0…](https://stellar.expert/explorer/testnet/tx/a6aa84f05e86a5b2fdeda5e511f5f8385c013dfaa442c0eb716e369404437f5d) |
| `prove` | ok | 28,718,177 | [153e012b…](https://stellar.expert/explorer/testnet/tx/153e012ba2341454c15c1af80293873737af4007834c16901d3451bfec78f60f) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,150,080 | [258a7ab6…](https://stellar.expert/explorer/testnet/tx/258a7ab642204aba7f0a9f0e8fc06336381afc596c45ca086f1ba565b3c832ba) |
| `take` | ok | 1,126,554 | [8b27951e…](https://stellar.expert/explorer/testnet/tx/8b27951e551130453c349c3eeaa399d722b8a17ae380497b017816c8a2eea3f1) |
| `claim` | ok | 901,981 | [8a60e829…](https://stellar.expert/explorer/testnet/tx/8a60e82955572107b5eff32e341362d78968cca86e264acbf9059dc89614d2cd) |
| `challenge` | ok | 1,132,331 | [a5ddf2c5…](https://stellar.expert/explorer/testnet/tx/a5ddf2c521eee2eebac0452ecb327bf16cd787dff6029bbb834870594016d8eb) |
| `prove` | refused: `#105` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,126,347 | [f5e8701e…](https://stellar.expert/explorer/testnet/tx/f5e8701ec8a5fc2d55d2749f1946a66c341fa3952c5e231614c48dafde08237b) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,150,080 | [e03806d4…](https://stellar.expert/explorer/testnet/tx/e03806d49d11b77ae417ee97d70696eeb3a017561f76017e24a86196f50ea0b6) |
| `take` | ok | 1,126,554 | [13c900c7…](https://stellar.expert/explorer/testnet/tx/13c900c71c79bb64670e217a8d224eae9f2fe1a42dce11bd6350298086a94622) |
| `claim` | ok | 901,981 | [51890731…](https://stellar.expert/explorer/testnet/tx/51890731c5f9f41f9cdf69307d5fd52c0422f8c1a90ee90281898e19c949ac65) |
| `challenge` | ok | 1,132,331 | [bfb51844…](https://stellar.expert/explorer/testnet/tx/bfb51844f70642d492332b2829c496b22b251b048dc3eba38df475797c64b77e) |
| `prove` | ok | 50,423,524 | [435f66dc…](https://stellar.expert/explorer/testnet/tx/435f66dc5d2e77aa70f9e71e088c9e270532c05cedd05df84a7c8f89386a1301) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 976,592 | [13d54598…](https://stellar.expert/explorer/testnet/tx/13d545988a355997f6ab54b2de7b1b327f1cdd0e6d481975e2e30a83126e3f87) |
| `open_account` | `"1"` | 1,822,345 | [8e09119c…](https://stellar.expert/explorer/testnet/tx/8e09119c52d992496dd955039fc6f3bec20a82df411f387f3eafa9ac5efdea87) |
| `mint` | `"150000"` | 29,174,236 | [3477c0b9…](https://stellar.expert/explorer/testnet/tx/3477c0b936b154357343e0a166955c944a04b3f0dce856e6393a6031a7ce0870) |
| `redeem` | `"1"` | 1,308,746 | [44b6477f…](https://stellar.expert/explorer/testnet/tx/44b6477f7de5f931cb4e003658f8382ce30ce2af4f5044a54bd2b499cc6dce4f) |
| `prove_payout` | ok | 28,805,418 | [4a3cf873…](https://stellar.expert/explorer/testnet/tx/4a3cf873541ae2ddc6552d86b6e6ce26185e68f3f94b60247516741e147506d9) |

### Rent paid ahead for the engine, its verifier, the escrow and the mint

| step | result | CPU | tx |
|---|---|---|---|
| `extend_engine_ttl` | `500000` |  | [391e7147…](https://stellar.expert/explorer/testnet/tx/391e7147bcbf71d7e5d4567ca215d3560ac0fcf3434242488a6af32cc344216d) |
| `extend_verifier_ttl` | `500000` |  | [c71209e2…](https://stellar.expert/explorer/testnet/tx/c71209e20f07bae715d1a86eaaf06755cfc5c03c55e459cf644e8118a3c9f7ea) |
| `extend_escrow_ttl` | `"TTL already at least 500000"` |  |  |
| `extend_mint_ttl` | `"TTL already at least 500000"` |  |  |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
