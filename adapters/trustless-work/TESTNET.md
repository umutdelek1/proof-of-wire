# The adapter on Stellar testnet

Recorded by `.github/workflows/trustless-work.yml` at **2026-12-20T10:56:07.058Z**. Trustless Work's contract was built from
[their code at ec41825](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0) and not changed. The bank and the USDC are synthetic, and the fee address is ours, not theirs.

| Contract | Address |
|---|---|
| Adapter | [`CDKP74RZF3CSQDFYCZKITXUYD4HXXYG367EDZSGARHLBG65SB3L4XJY2`](https://stellar.expert/explorer/testnet/contract/CDKP74RZF3CSQDFYCZKITXUYD4HXXYG367EDZSGARHLBG65SB3L4XJY2) |
| PoW Engine | [`CA75SJMLUFUSPP5AVWXK2FLMSWV7EOAMHKJ53WOTG5ZEJ55MD7WHCEIP`](https://stellar.expert/explorer/testnet/contract/CA75SJMLUFUSPP5AVWXK2FLMSWV7EOAMHKJ53WOTG5ZEJ55MD7WHCEIP) |

## A forged receipt is refused, then the bank’s own releases the escrow

Trustless Work escrow [`CBOSXSTL…`](https://stellar.expert/explorer/testnet/contract/CBOSXSTLAAOZTM2B2TOHMBJJ66KBFIBPIAFXYNFHYKYNGREZN54WGWMK), ends **released**. Afterwards the buyer has 299.10 USDC and the seller 1700.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`9e51a6ed…`](https://stellar.expert/explorer/testnet/tx/9e51a6ed0035453770bdeeff1d1b7976c9228a7c020d36849140b01f2d029c04) | 935,281 |
| `accept` | anyone, on the adapter | [`2bf83dcc…`](https://stellar.expert/explorer/testnet/tx/2bf83dcc320a5f1831c3276e1d27cc96a4b26918f12d1fa0cc815eea52852e90) | 793,901 |
| `fund_escrow` | seller, on Trustless Work | [`23109381…`](https://stellar.expert/explorer/testnet/tx/231093814cad31e9a6effd0a5ac9813e03eb722552bb25e50a939e1732da52d2) | 1,132,594 |
| `prove` | anyone, on the adapter | refused: `BadSignature` |  |
| `prove` | anyone, on the adapter | [`cdaee7f7…`](https://stellar.expert/explorer/testnet/tx/cdaee7f752d6f7d3b92405d7cc1af4aab1e44a4c38ea6258a5a028eae80cbfa1) | 31,406,852 |

## The seller disputes although the pesos came: the receipt resolves it for the buyer

Trustless Work escrow [`CDVRQF2K…`](https://stellar.expert/explorer/testnet/contract/CDVRQF2K53ABKDL2IWIMMFV52EETEUFNQCBE4YZLND46DM6MYTCAQFKE), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1400.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`d9ce294a…`](https://stellar.expert/explorer/testnet/tx/d9ce294abcc51e3df6eede60e3fe321b7603cea6a4158c32ca2031317d781450) | 935,281 |
| `accept` | anyone, on the adapter | [`f304451a…`](https://stellar.expert/explorer/testnet/tx/f304451a6c02906db51ee3db3339ccd1f0f0b0fce7b8d9df4c65db9a984ad921) | 794,701 |
| `fund_escrow` | seller, on Trustless Work | [`1c61d1c1…`](https://stellar.expert/explorer/testnet/tx/1c61d1c12ca22c748fa0c750a80f233683de1e563658d029729447aee3a1bd41) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`907a5714…`](https://stellar.expert/explorer/testnet/tx/907a5714748bb093afae809a762b16909cc15dfc3cc36934054941760ea10ab1) | 898,984 |
| `prove` | anyone, on the adapter | [`3ffe8367…`](https://stellar.expert/explorer/testnet/tx/3ffe83674b92b0ff26d5c87cbeeca1fa880ef3689c32fc43a99945cc636daac1) | 30,814,134 |

## Nobody pays: the seller gets the USDC back (two minutes here, so that it fits in a test)

Trustless Work escrow [`CCBWK5IZ…`](https://stellar.expert/explorer/testnet/contract/CCBWK5IZKZAQCTULMDTZFTQHKDPFBTQ2PT3FRJAFMMOSUMH2QH7RYVMM), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1399.10.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`29049af9…`](https://stellar.expert/explorer/testnet/tx/29049af97631efbb5343b90e128d9a4af30974d8c9b4be6a1114027e44f3ab2c) | 935,281 |
| `accept` | anyone, on the adapter | [`45c9fd0d…`](https://stellar.expert/explorer/testnet/tx/45c9fd0d2d3d5b4c9f2ebe3356137ce2780a7244b5f8e8be8b8d152a7eabf5ad) | 793,901 |
| `fund_escrow` | seller, on Trustless Work | [`22a396e3…`](https://stellar.expert/explorer/testnet/tx/22a396e34ec38f8c0a65464fba92a915d2875e6248a25ce7a37537f9014de2de) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`dbab0bd0…`](https://stellar.expert/explorer/testnet/tx/dbab0bd0dab11dc607fb9942e84725fb255f82a18ced020dc746c3806828f078) | 898,984 |
| `expire` | anyone, on the adapter | refused: `TooEarly` |  |
| `expire` | anyone, on the adapter | [`b5940aca…`](https://stellar.expert/explorer/testnet/tx/b5940aca46b1da7bdd9deb4c8f23b3df961de2336f07df67815d177d1d0eef66) | 2,882,135 |
