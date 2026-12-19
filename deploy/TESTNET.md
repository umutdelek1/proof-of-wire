# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-19T14:30:26.690Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CDP2HLSQWC2TBUGI6AJGL3Z5DEIQJGXDEONFRTPENNVRI7UDYIPF4WF7`](https://stellar.expert/explorer/testnet/contract/CDP2HLSQWC2TBUGI6AJGL3Z5DEIQJGXDEONFRTPENNVRI7UDYIPF4WF7) |
| verifier | [`CCEL5A46EUNRZHI54MYXVRD6OM2NG3L7WX54YW2KMHENXO5G23PTEINJ`](https://stellar.expert/explorer/testnet/contract/CCEL5A46EUNRZHI54MYXVRD6OM2NG3L7WX54YW2KMHENXO5G23PTEINJ) |
| engine | [`CDWB673X42L5JQFFHB33QQVD2LY237VQJDKVDBIKOLMYCM7AUFOP5645`](https://stellar.expert/explorer/testnet/contract/CDWB673X42L5JQFFHB33QQVD2LY237VQJDKVDBIKOLMYCM7AUFOP5645) |
| escrow | [`CD2QELEBMNTAWFT3VKDOAB63T2BFKNWYGRNHGZHND2LKLAI2WWFOXQCA`](https://stellar.expert/explorer/testnet/contract/CD2QELEBMNTAWFT3VKDOAB63T2BFKNWYGRNHGZHND2LKLAI2WWFOXQCA) |
| mint | [`CDU6AC6KJGATIK63O3VKTN4ECB2YRQFHEPPNABUZDA7ZZCNSQTHNI6WM`](https://stellar.expert/explorer/testnet/contract/CDU6AC6KJGATIK63O3VKTN4ECB2YRQFHEPPNABUZDA7ZZCNSQTHNI6WM) |
| wmxn_sac | [`CCVTUFDTHGQXMGHCOQZ2PSAY43N5TCO3PLIGOZ6RJW2EMYOXRLZ7LO3O`](https://stellar.expert/explorer/testnet/contract/CCVTUFDTHGQXMGHCOQZ2PSAY43N5TCO3PLIGOZ6RJW2EMYOXRLZ7LO3O) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,071,233 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,412,114 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,107,150 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,443,779 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,748,265 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 765,532 | [766b7b61…](https://stellar.expert/explorer/testnet/tx/766b7b61844f9b5fff1be89bb1e6a6461c23a2058613bbed4627447fcd6563fa) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 761,607 | [2e96edcd…](https://stellar.expert/explorer/testnet/tx/2e96edcdac2e881686d8408cececb7a97df6d7cadb2fdc775b439f9435883c1b) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 765,532 | [34951b5f…](https://stellar.expert/explorer/testnet/tx/34951b5f3802ea905d63f34e451db8e906bab47d2b5bf8a60b724782f9f6ace0) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 719,085 | [a0effa23…](https://stellar.expert/explorer/testnet/tx/a0effa232a90115a41f8988d6b3a346e997568982ca1bc8340140a1244bd495b) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 723,452 | [2e641739…](https://stellar.expert/explorer/testnet/tx/2e641739f600dd78a18994ec4d4c5ca935d38c5984ede97485d0503ef8ec0f9e) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,152,319 | [e858403c…](https://stellar.expert/explorer/testnet/tx/e858403ca0c56c4262682a14447f41b517ce6875e8a796bc34e3923bd80d0dca) |
| `take` | ok | 1,126,554 | [c4aa52ae…](https://stellar.expert/explorer/testnet/tx/c4aa52aec9aeb48daa5f7aa794365f4fc4d174b225f9f98826dc53ec49983bb2) |
| `claim` | ok | 901,981 | [40d81aff…](https://stellar.expert/explorer/testnet/tx/40d81aff9bd3c752ea6f646c2681d051e2fda3268c116b4982d7dc4815bc9486) |
| `finalize` | `{"tag":"Released"}` | 1,126,757 | [ecae9a69…](https://stellar.expert/explorer/testnet/tx/ecae9a698213e823d81918bfbf9511517d50fc1769f18910d2eef75d707a6ff7) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,150,080 | [5b9462ce…](https://stellar.expert/explorer/testnet/tx/5b9462ce6154791bd041a365589226d448c13af89952fe50dca10879a3e86995) |
| `take` | ok | 1,126,554 | [fc0230b6…](https://stellar.expert/explorer/testnet/tx/fc0230b64c8968144dc969cac3017b7193b2e02c12811ee47b29ee38b799af19) |
| `claim` | ok | 901,981 | [3ffb5c68…](https://stellar.expert/explorer/testnet/tx/3ffb5c6831c37ebca0e187c6c9eca333aa7e973cafbb609ef071c25c9fb1f2ca) |
| `challenge` | ok | 1,132,331 | [07ac55dd…](https://stellar.expert/explorer/testnet/tx/07ac55dd2a62a92c016a1432220fbcb3eb0806737d4a8ace172cc4d55cfc4a9a) |
| `prove` | ok | 28,689,678 | [af7aa62e…](https://stellar.expert/explorer/testnet/tx/af7aa62e86917479180fff596a72cae0c5b974a1f216aeb4567e783260ecae9c) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,150,080 | [f9357226…](https://stellar.expert/explorer/testnet/tx/f93572261ca0af190cb4f0cb043c314710cf9c9534cac684c7fa1dde3c1c5e1c) |
| `take` | ok | 1,126,554 | [5ab58ca0…](https://stellar.expert/explorer/testnet/tx/5ab58ca0d2ab6eaf92b6d70588a412d8cd06614d41395f63225b53aa595ce92c) |
| `claim` | ok | 901,981 | [b0437b1b…](https://stellar.expert/explorer/testnet/tx/b0437b1b330a83c86edb2946a6dda045084e6132dd779a511fdf1467f2c22509) |
| `challenge` | ok | 1,132,331 | [85eb0860…](https://stellar.expert/explorer/testnet/tx/85eb0860f8bda709e0df9191d4aaa24bb8ad0a8e6cb243dce12277cbc89ff62d) |
| `prove` | refused: `#105` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,126,347 | [2ac7ff30…](https://stellar.expert/explorer/testnet/tx/2ac7ff3010b9518711b2adc00050123864752f798837d7bd029a4066f7b8008f) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,150,080 | [639e608f…](https://stellar.expert/explorer/testnet/tx/639e608f70623ce8a76247b070e785a2859e957c7dd171011bdd3fa1506e1192) |
| `take` | ok | 1,126,554 | [b7d0f457…](https://stellar.expert/explorer/testnet/tx/b7d0f457429355b5ce2069013081078f55154881d30f5f92fd747d1f65b36262) |
| `claim` | ok | 901,981 | [25df499a…](https://stellar.expert/explorer/testnet/tx/25df499a21f7d166723c92bd5b4142a0b9940b57f0c51e76d97b1be7e7595c9e) |
| `challenge` | ok | 1,132,331 | [e357ee27…](https://stellar.expert/explorer/testnet/tx/e357ee27dc47f33587ab3fe51d17682cb838313c25a486f87dfe1698b0da1565) |
| `prove` | ok | 50,375,182 | [6266e016…](https://stellar.expert/explorer/testnet/tx/6266e0161524831634461b65afa45943e7af51834d4ff31f410f22b1082166c2) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 976,592 | [41cadaed…](https://stellar.expert/explorer/testnet/tx/41cadaed123a6281a467dc13d8035f9d6c82c931a1faa80abc104e196ceed25c) |
| `open_account` | `"1"` | 1,823,321 | [6b85a61c…](https://stellar.expert/explorer/testnet/tx/6b85a61cdbfed94cef3c766aa501de6d7adabb9c037c18498daad1e5ab85501e) |
| `mint` | `"150000"` | 29,153,462 | [b64365c9…](https://stellar.expert/explorer/testnet/tx/b64365c978d98e6ef866498cc4ca1dab298f232c22f2a9d2109a3ca5d510ebaf) |
| `redeem` | `"1"` | 1,308,954 | [f9ab8b69…](https://stellar.expert/explorer/testnet/tx/f9ab8b692050aceff955e7dae7585b79fddf76c6f65574b5a938a6d4f087dd86) |
| `prove_payout` | ok | 28,763,270 | [292717b7…](https://stellar.expert/explorer/testnet/tx/292717b7647ac885598e68a18472dd8639a9800ad9a7d3fa40d11df45d6cb374) |

### Rent paid ahead for the engine, its verifier, the escrow and the mint

| step | result | CPU | tx |
|---|---|---|---|
| `keep_alive` | ok | 607,040 | [98f64cb1…](https://stellar.expert/explorer/testnet/tx/98f64cb124aece7cf4369ea298748b398f3b5b5eb8ddb95ee17e146e7c311dc3) |
| `keep_alive` | ok | 645,239 | [fc70a706…](https://stellar.expert/explorer/testnet/tx/fc70a706fda32baad8a9c450ccb9044aad3094c1ffe51dd26977c51e44f8e4ce) |
| `keep_alive` | ok | 696,768 | [761dc28c…](https://stellar.expert/explorer/testnet/tx/761dc28c85bfc8720d734bf99250bd16403f236ad619be030ba83b2aceedbe58) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
