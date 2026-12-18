# The adapter on Stellar testnet

Recorded by `.github/workflows/trustless-work.yml` at **2026-12-18T13:57:47.738Z**. Trustless Work's contract was built from
[their code at ec41825](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0) and not changed. The bank and the USDC are synthetic, and the fee address is ours, not theirs.

| Contract | Address |
|---|---|
| Adapter | [`CCPGFRDTUGS6OS6PU3NE3C36ZQ77Q6ITETAXW6A3M7B2XWKWDL5DOLIA`](https://stellar.expert/explorer/testnet/contract/CCPGFRDTUGS6OS6PU3NE3C36ZQ77Q6ITETAXW6A3M7B2XWKWDL5DOLIA) |
| PoW Engine | [`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`](https://stellar.expert/explorer/testnet/contract/CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC) |

## A forged receipt is refused, then the bank’s own releases the escrow

Trustless Work escrow [`CD5A5JSZ…`](https://stellar.expert/explorer/testnet/contract/CD5A5JSZW7B4UKHKMY43RJGQTKFFYCZ57WQD2TVBBBH3NARG4Q7VNYEV), ends **released**. Afterwards the buyer has 299.10 USDC and the seller 1700.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`9fda6e63…`](https://stellar.expert/explorer/testnet/tx/9fda6e63d74650d4b5873e5e935daa1870f7dda15af7b7465e058ee57fbb342b) | 935,281 |
| `accept` | anyone, on the adapter | [`1880889f…`](https://stellar.expert/explorer/testnet/tx/1880889fefc649c91172c19c775514ba017964cf032db01be9a8e2bba64fd835) | 755,568 |
| `fund_escrow` | seller, on Trustless Work | [`625dbc37…`](https://stellar.expert/explorer/testnet/tx/625dbc378d71b7981209ae1ce8d37ff0d78b02d86e11a098dd771255a4c294d6) | 1,133,294 |
| `prove` | anyone, on the adapter | refused: `BadSignature` |  |
| `prove` | anyone, on the adapter | [`7b88589e…`](https://stellar.expert/explorer/testnet/tx/7b88589e30a9330cfcc48ae90155e92855ab8150ad17f1d192bd897b7ab62f87) | 30,826,738 |

## The seller disputes although the pesos came: the receipt resolves it for the buyer

Trustless Work escrow [`CD6R7NI5…`](https://stellar.expert/explorer/testnet/contract/CD6R7NI5VNR7Z2XYDSEIZ6GYX5QC44DP6CHEXPYX7FDUJPXGPUWLD2JW), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1400.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`227251d6…`](https://stellar.expert/explorer/testnet/tx/227251d61e820d70bdf8f6121e3ce0af88ce60852cbfb3974c9121cd96fb3fe3) | 935,281 |
| `accept` | anyone, on the adapter | [`4cbe4338…`](https://stellar.expert/explorer/testnet/tx/4cbe43385888d1250528d8710d7750f18e61fbbfe4b133f820542fc58ba561a6) | 755,568 |
| `fund_escrow` | seller, on Trustless Work | [`c7c61a44…`](https://stellar.expert/explorer/testnet/tx/c7c61a444773113324daa4254524dabce4428dfcb405a7469d1d899d062a728a) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`9a4aea06…`](https://stellar.expert/explorer/testnet/tx/9a4aea069d714517f2a9a3cde1afeaad3294105012815ac6fd9bea2ec54e120d) | 898,984 |
| `prove` | anyone, on the adapter | [`f550a1ec…`](https://stellar.expert/explorer/testnet/tx/f550a1ecd96c4933cdd43876e8bace5c99214d13fa06fcfa8bcebeee7040c807) | 30,294,433 |

## Nobody pays: the seller gets the USDC back (two minutes here, so that it fits in a test)

Trustless Work escrow [`CCYTSWDN…`](https://stellar.expert/explorer/testnet/contract/CCYTSWDNISPHOI5YKO65O7ZRLJXUQZQFBZGGJSQNLTTTUJUYGTLJZIHD), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1399.10.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`fa1b1123…`](https://stellar.expert/explorer/testnet/tx/fa1b1123f009cf5dfe7a5d1df635088d04fc8a661f4abcfeed04168c1fd7f505) | 935,281 |
| `accept` | anyone, on the adapter | [`d163d1a4…`](https://stellar.expert/explorer/testnet/tx/d163d1a41ae866c9c9115ae19df485c13ff7ef01c7a4600c757fe7b61c3a5e95) | 755,568 |
| `fund_escrow` | seller, on Trustless Work | [`e8f230a1…`](https://stellar.expert/explorer/testnet/tx/e8f230a12b788c988276e138072b8b9f6f1b8b96e0e801ac429d3709d1f15e60) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`b3af54ea…`](https://stellar.expert/explorer/testnet/tx/b3af54ea4a7c0083c40c58a5cfd0bd787ad9b99b1fec7d000955c17168e8642c) | 898,984 |
| `expire` | anyone, on the adapter | refused: `TooEarly` |  |
| `expire` | anyone, on the adapter | [`76a8bc30…`](https://stellar.expert/explorer/testnet/tx/76a8bc30ffaa51d8ea494a2adfc7561108c01ae0220b8118bf703b623d7b11fd) | 2,806,707 |
