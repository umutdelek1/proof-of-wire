# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-16T07:22:16.630Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not Banxico or a UK bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CCQZ43PYZRFUY7UHAO2PLKND6W75DRHK7MKXE543HQD5QIMCF6YOHPLK`](https://stellar.expert/explorer/testnet/contract/CCQZ43PYZRFUY7UHAO2PLKND6W75DRHK7MKXE543HQD5QIMCF6YOHPLK) |
| verifier | [`CA35O4B2CSU3EXVNCLTBF4SWVJDPEAPRLMGAAVPTXM6IEEU6IZTBKRYI`](https://stellar.expert/explorer/testnet/contract/CA35O4B2CSU3EXVNCLTBF4SWVJDPEAPRLMGAAVPTXM6IEEU6IZTBKRYI) |
| engine | [`CBOL2HT5O2HBZW2QJMQDD3TGZYKDB5CKW77HUUIQ6G27FQWRXRHAIJRU`](https://stellar.expert/explorer/testnet/contract/CBOL2HT5O2HBZW2QJMQDD3TGZYKDB5CKW77HUUIQ6G27FQWRXRHAIJRU) |
| escrow | [`CAKNZ53FFGM3B75O7RIQCUY5YU6ESFERKYQPNON4ZZGMQT6CQOF5JDRY`](https://stellar.expert/explorer/testnet/contract/CAKNZ53FFGM3B75O7RIQCUY5YU6ESFERKYQPNON4ZZGMQT6CQOF5JDRY) |
| mint | [`CDNN4HES3WO3QIG4DYTHFSAQO255JFVYCHGZVEYILXBFDSWTMOHJAJAN`](https://stellar.expert/explorer/testnet/contract/CDNN4HES3WO3QIG4DYTHFSAQO255JFVYCHGZVEYILXBFDSWTMOHJAJAN) |
| wmxn_sac | [`CAWUSZ7YNOBV3I5G23C6FXX6XFA2PG6ZPNUPJ5BUNTVU3CT7LUU5NCZN`](https://stellar.expert/explorer/testnet/contract/CAWUSZ7YNOBV3I5G23C6FXX6XFA2PG6ZPNUPJ5BUNTVU3CT7LUU5NCZN) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,050,697 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,371,418 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,086,024 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,420,805 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,725,399 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 720,426 | [07e2b1db…](https://stellar.expert/explorer/testnet/tx/07e2b1dbc0bbbd9b07e822fa25126dfe0606b2ce14ea2988fc4a24c647cbbcf0) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 717,145 | [0d5f4be9…](https://stellar.expert/explorer/testnet/tx/0d5f4be9600facbd811105a26305a1d71e6d562a59f1339d767d4d2179137f39) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 720,426 | [12397144…](https://stellar.expert/explorer/testnet/tx/1239714487458fe684258c3aac9f750fc3f35e7b546d276c40948baa834abb1f) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 675,674 | [c7d938bf…](https://stellar.expert/explorer/testnet/tx/c7d938bf0f579bb6f9f778ec092f95bedfbcab83642a6ad610b0654a32f7f0e5) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 679,176 | [1117f8f7…](https://stellar.expert/explorer/testnet/tx/1117f8f72c500893fedfa69e854b2593dbd3441f57723b26a0b0a4c98e55ea2e) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 984,579 | [6fa1193f…](https://stellar.expert/explorer/testnet/tx/6fa1193f95f09e8fbfb7edf8aad30afad494415cf3de69ad21e570715648216c) |
| `take` | ok | 1,015,462 | [dc719498…](https://stellar.expert/explorer/testnet/tx/dc7194989c50e852b77bde7ed5a2a490fb1db592f6cda2dd6a3a292944556e5e) |
| `claim` | ok | 760,804 | [4f45467b…](https://stellar.expert/explorer/testnet/tx/4f45467b9dc59fb7dd34f86ae567fefee8075a28e4561d52f8f7557f8c7f84df) |
| `finalize` | `{"tag":"Released"}` | 1,010,015 | [6df13294…](https://stellar.expert/explorer/testnet/tx/6df1329413dcb52d93df46147c55274537fffa9c50eddcd1955f3f00b35b5635) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 986,754 | [20012ecb…](https://stellar.expert/explorer/testnet/tx/20012ecb1f99d961fdd3f1ff7403782c699d0b5de63ffe57f82dd798fde4d5f1) |
| `take` | ok | 1,015,462 | [353925d9…](https://stellar.expert/explorer/testnet/tx/353925d900d272b98bc7bfcec19c53b37c106845520477f9dcca3fd70fec859e) |
| `claim` | ok | 760,804 | [dfed20f6…](https://stellar.expert/explorer/testnet/tx/dfed20f618a57737d57ddfc7ed925a03cd852d2fcf7187aecebefb611bee218f) |
| `challenge` | ok | 1,017,300 | [36af4737…](https://stellar.expert/explorer/testnet/tx/36af47373485cbb94cb4b500aad3400c02cb4276c81c8552c8586648ea8cf2ed) |
| `prove` | ok | 28,438,719 | [efe051f9…](https://stellar.expert/explorer/testnet/tx/efe051f9c20fc45317bba6095a8c92d66ef8e18b755f7d14eba40f9b64bd8d77) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 986,754 | [98c102e5…](https://stellar.expert/explorer/testnet/tx/98c102e54da746339de28e564af23aa30142fa5095d920ac18f04cba96b34dec) |
| `take` | ok | 1,015,462 | [b15a8a8a…](https://stellar.expert/explorer/testnet/tx/b15a8a8a01cd1deb180dbf63578a4c4656984fe12ce711814eed0d2a5b2d87d5) |
| `claim` | ok | 760,804 | [97d07166…](https://stellar.expert/explorer/testnet/tx/97d071661369b40ccff30c814b78f1ec509f8a254118df268316ba5860eeffda) |
| `challenge` | ok | 1,017,300 | [ee408b1b…](https://stellar.expert/explorer/testnet/tx/ee408b1b9ef0069df52edcea9f233ba6d2502e1c2a811a5f1668354293cbe8b6) |
| `prove` | refused: `BadSignature` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,011,612 | [8b1dc4b0…](https://stellar.expert/explorer/testnet/tx/8b1dc4b0b1b9842de34c778ef5a0b12420014da53459459c38c1060d664e0466) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 986,754 | [445a5fc4…](https://stellar.expert/explorer/testnet/tx/445a5fc469165a55c6ede2779402a657a664f87cc4654e3a53cb67344addffc4) |
| `take` | ok | 1,015,462 | [9ea149bd…](https://stellar.expert/explorer/testnet/tx/9ea149bd01ea55a383ef18884694f77f1d28c2ea4a13a269edd4851d74c36d9d) |
| `claim` | ok | 760,804 | [0365f767…](https://stellar.expert/explorer/testnet/tx/0365f767504b903a5502be84f461de1eb04ff0953329b1b19a3604aec51eedfc) |
| `challenge` | ok | 1,017,300 | [da7fdd33…](https://stellar.expert/explorer/testnet/tx/da7fdd3374bc588fab2ad5dff8eda50c7da0aef38bf225849cbb2a907f071862) |
| `prove` | ok | 46,993,322 | [5ce4ca2d…](https://stellar.expert/explorer/testnet/tx/5ce4ca2d1b4dc9100b879b09f5fd82af0ea02c55f060521356e01c323f99a96f) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 841,615 | [991be706…](https://stellar.expert/explorer/testnet/tx/991be7068b1ef11dde42d1aa6c095d2911452243dba7396445b4c91c3f105d16) |
| `open_account` | `"1"` | 1,684,101 | [87b17f9c…](https://stellar.expert/explorer/testnet/tx/87b17f9c62e0b1aad378db72a5b3445d849f7ad1f65d984aeb175220acdc6a72) |
| `mint` | `"150000"` | 28,440,972 | [6c62b804…](https://stellar.expert/explorer/testnet/tx/6c62b804655df1f1660afc7ba5ab1eecc475e5b623a508e1d6ee1094a2f1f41c) |
| `redeem` | `"1"` | 1,177,470 | [644cd016…](https://stellar.expert/explorer/testnet/tx/644cd016d7ef497eb5556aeb721298633ecceb5db7bd516b80b618f91b97bffa) |
| `prove_payout` | ok | 28,318,787 | [655110e1…](https://stellar.expert/explorer/testnet/tx/655110e12386d6e1fb8f33b10bcbfd2ff4efb21b50b87b0261cf7786ac530200) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
