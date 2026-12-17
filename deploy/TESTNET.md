# Proof of Wire on Stellar testnet

Deployed and exercised by `.github/workflows/testnet.yml` at **2026-12-17T14:07:03.368Z**. Every row below is a real testnet transaction; click through to Stellar Expert.

> Demo deployment. The bank keys are synthetic test keys (deploy/demo-bank), not any real bank. key_delay is 0 here; production uses days.

## Contracts

| contract | id |
|---|---|
| usdc_sac | [`CDGSRWDI7EQHHIDU4JH3HVTYGKS4GZVRJS4ZNRTT5SAWBAH2KAKZQCTD`](https://stellar.expert/explorer/testnet/contract/CDGSRWDI7EQHHIDU4JH3HVTYGKS4GZVRJS4ZNRTT5SAWBAH2KAKZQCTD) |
| verifier | [`CB6WTSTKY6A333GMBGIYFSMZOOFHKDNTBAKJQHHRJD3ZGLIDGWC2TJAU`](https://stellar.expert/explorer/testnet/contract/CB6WTSTKY6A333GMBGIYFSMZOOFHKDNTBAKJQHHRJD3ZGLIDGWC2TJAU) |
| engine | [`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`](https://stellar.expert/explorer/testnet/contract/CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC) |
| escrow | [`CBN7JADAALYQOAZBRIRATXDP635XAT6ITIFU4AEP6DLUWIXFCORDVXGT`](https://stellar.expert/explorer/testnet/contract/CBN7JADAALYQOAZBRIRATXDP635XAT6ITIFU4AEP6DLUWIXFCORDVXGT) |
| mint | [`CCARQ5QS6JW7VM3IW64ZF7XJGBBFHQ2UEQABQEIKROA3B5ZDMFGWJBG5`](https://stellar.expert/explorer/testnet/contract/CCARQ5QS6JW7VM3IW64ZF7XJGBBFHQ2UEQABQEIKROA3B5ZDMFGWJBG5) |
| wmxn_sac | [`CA2KN3B6IZDA6AGZ7WN7CS6NTWXH6NZ6C5DFFL4WLT4ISHAWDKE3VAPP`](https://stellar.expert/explorer/testnet/contract/CA2KN3B6IZDA6AGZ7WN7CS6NTWXH6NZ6C5DFFL4WLT4ISHAWDKE3VAPP) |

## PoW Engine: one document per signature scheme, verified on testnet

| document | verified | issuer | CPU instructions |
|---|---|---|---|
| MX · SPEI CEP (RS512) | yes | MX_BANXICO | 27,071,824 |
| UK · Open Banking (PS256) | yes | GB_OB | 27,418,341 |
| IN_NIC_IRP (RS256) | yes | IN_NIC_IRP | 27,107,150 |
| SA_ZATCA (ES256K) | yes | SA_ZATCA | 5,443,779 |
| FAPI_ES256 (ES256) | yes | FAPI_ES256 | 3,748,265 |

## End-to-end flows

### Register issuer keys in PoW Engine

| step | result | CPU | tx |
|---|---|---|---|
| `propose_key` | `"a636ad7160d1a8ee99281c01ad73d2e24c26fba` | 765,532 | [2794470e…](https://stellar.expert/explorer/testnet/tx/2794470e1f09cc7ae7368cdc53cab865f82d1d663c68bf766e5ec16a80bbd0c7) |
| `propose_key` | `"4a81d3e90226e535c7aac3e2bd1be47d2eb67ff` | 761,607 | [f77d9d2b…](https://stellar.expert/explorer/testnet/tx/f77d9d2b243cd77ac76e41640dd049500df0f391d795fe183297749a1dc69312) |
| `propose_key` | `"2a66627100c59f8bc52832d7ec2697e4e2bd064` | 765,532 | [704b5282…](https://stellar.expert/explorer/testnet/tx/704b52829494eab98718e049e773b8c95a1674030deee764b6939da2a64d0ea1) |
| `propose_key` | `"381e35d1bacd478aa29ed6a151529a750626a0d` | 719,085 | [27f2d07c…](https://stellar.expert/explorer/testnet/tx/27f2d07c5c2f1df8b5be1e9181a2eef3bd9fd8693d8461e7cd24c871f0cf16f7) |
| `propose_key` | `"79cfafb00535fa3c2ec6ce51651e499fdd1c8ed` | 723,452 | [af4b3fc7…](https://stellar.expert/explorer/testnet/tx/af4b3fc71e839d725031b01e07dd0eab99c0a23d5ab4e90f4625c854adb1dcae) |

### Escrow · MX SPEI · optimistic release (receipt never revealed) → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"1"` | 1,122,489 | [59a83575…](https://stellar.expert/explorer/testnet/tx/59a83575bf58127c00f2787c810ef26497ce22a735bbd1b3bfe8bf44e3064031) |
| `take` | ok | 1,099,748 | [6282b93f…](https://stellar.expert/explorer/testnet/tx/6282b93febc1d5a1cb767a86ba1b9d63feee15796b9ada50745967fcc3643f58) |
| `claim` | ok | 877,679 | [81374498…](https://stellar.expert/explorer/testnet/tx/81374498669a8229087ec2f4933830a6bf61678abb009826e7877ecccf550cec) |
| `finalize` | `{"tag":"Released"}` | 1,094,520 | [838aa223…](https://stellar.expert/explorer/testnet/tx/838aa22306909868c4d90e75428d15abaef3976a98b908ee7b115935a765ef56) |

### Escrow · MX SPEI · seller disputes, valid receipt revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"2"` | 1,123,600 | [8ffe2ece…](https://stellar.expert/explorer/testnet/tx/8ffe2eceaedae7d1b4492edf9460f1b0fea87e82542fa88f79db6ddc3382062a) |
| `take` | ok | 1,099,748 | [39242fa7…](https://stellar.expert/explorer/testnet/tx/39242fa73b79dfc0692cf3d6a390401d43e3d3d12dbd957279aa220a369ac38b) |
| `claim` | ok | 877,679 | [cdec62d1…](https://stellar.expert/explorer/testnet/tx/cdec62d18f2238712492d7d4ba44d3b04569e747b4bb5ba54a13f62773143a72) |
| `challenge` | ok | 1,105,529 | [b2992ce8…](https://stellar.expert/explorer/testnet/tx/b2992ce8146aa5a3dfd7f2df3e2c5ef28134f22f31720b9c5cecb88b3f627ba4) |
| `prove` | ok | 28,589,018 | [d07d18f9…](https://stellar.expert/explorer/testnet/tx/d07d18f91b06c216259baa34f0466a56678efe93c85cb4b2d5e9377619666c80) |

### Escrow · MX SPEI · forged receipt refused, refunded to seller → **Refunded**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"3"` | 1,123,600 | [32843e7f…](https://stellar.expert/explorer/testnet/tx/32843e7f303a5618840b60f49e86b000fb80e14db8b53be21219b0187383f1d6) |
| `take` | ok | 1,099,748 | [0edf318c…](https://stellar.expert/explorer/testnet/tx/0edf318c3a8b98d325bb0c537970b0976c6094dc5460d731a1c5a162007a7be9) |
| `claim` | ok | 877,679 | [b630da7b…](https://stellar.expert/explorer/testnet/tx/b630da7b19f765c2666a1b58f0870e867fd27f7787e3101aed0dae5b0d72e3b7) |
| `challenge` | ok | 1,105,529 | [bc8d7e48…](https://stellar.expert/explorer/testnet/tx/bc8d7e485a24c456734df603e6af78a1479c74cca89c001639d3868981bff1db) |
| `prove` | refused: `BadSignature` (expected) |  |  |
| `finalize` | `{"tag":"Refunded"}` | 1,094,402 | [eeb98490…](https://stellar.expert/explorer/testnet/tx/eeb98490411c6db8e14e00ac19708ba1b2f6379b01dc83285d5df0546cf2b0b8) |

### Escrow · UK Faster Payments · seller disputes, bank-signed response revealed, released → **Released**

| step | result | CPU | tx |
|---|---|---|---|
| `open` | `"4"` | 1,123,600 | [978890af…](https://stellar.expert/explorer/testnet/tx/978890af041dacdcba6244df48040108f8df88a16c4e6294e7c58ae85536aef7) |
| `take` | ok | 1,099,748 | [6f3f3c24…](https://stellar.expert/explorer/testnet/tx/6f3f3c247160b8becd02e639c3524eef6c941a25dacc239f38db55de56e71c31) |
| `claim` | ok | 877,679 | [2b8b6e38…](https://stellar.expert/explorer/testnet/tx/2b8b6e38b998d885508bc378ad8bbe1c4b6206111c0f72643ca1a07636b11d91) |
| `challenge` | ok | 1,105,529 | [5aa6b723…](https://stellar.expert/explorer/testnet/tx/5aa6b723c1bea861330da083213ef6a5fb64df9246b6402372b8500d6e11692d) |
| `prove` | ok | 50,453,868 | [4884331f…](https://stellar.expert/explorer/testnet/tx/4884331fc19a5c8b30a1e7fbf99c7e296795678260cbd7af8f4575f39fb7b6e5) |

### Mint · deposit proven, wMXN minted, redeemed, payout proven

| step | result | CPU | tx |
|---|---|---|---|
| `post_bond` | ok | 974,728 | [8705464e…](https://stellar.expert/explorer/testnet/tx/8705464ea72e2ef9b474908551a23d9c14b75b34bf536413cb0899f4bc9fa312) |
| `open_account` | `"1"` | 1,823,307 | [1ab737bf…](https://stellar.expert/explorer/testnet/tx/1ab737bf7f545e02b6bec70c81a26d23f7316885292732e0a305bb6297caf054) |
| `mint` | `"150000"` | 29,145,031 | [98a53563…](https://stellar.expert/explorer/testnet/tx/98a535635e6547a3fdcf709a7e2a4017a024c9092a770bbd51b52aa2dcfd53d2) |
| `redeem` | `"1"` | 1,305,112 | [659c189d…](https://stellar.expert/explorer/testnet/tx/659c189dd4d4f098ba5943a175eacd63db382f16098b9972ca5079706d843f20) |
| `prove_payout` | ok | 28,756,412 | [649d114c…](https://stellar.expert/explorer/testnet/tx/649d114cb314f080aad9e610e7563f39e9b92dfb29c7416b4088aaf8cb89af3f) |

### Rent paid ahead for the engine, its verifier, the escrow and the mint

| step | result | CPU | tx |
|---|---|---|---|
| `keep_alive` | ok | 607,040 | [cbff5b27…](https://stellar.expert/explorer/testnet/tx/cbff5b27976e42e8353e50834ea2432142081da900d1088584772e194f90a219) |
| `keep_alive` | ok | 630,229 | [0e0513e7…](https://stellar.expert/explorer/testnet/tx/0e0513e7bdad63f121b81fe919f55bf0ebb7d50f6a2f35efc0f0cc936f5b8056) |
| `keep_alive` | ok | 696,754 | [63753ac6…](https://stellar.expert/explorer/testnet/tx/63753ac61623e4e30982fcc4e8015d86fea39257f5416dd397d00ef58529c176) |

PoW Mint stats after the run (centavos): minted 150000, paid out 50000, open 0, defaulted 0. wMXN issuer locked: yes.
