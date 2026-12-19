# The adapter on Stellar testnet

Recorded by `.github/workflows/trustless-work.yml` at **2026-12-19T10:22:06.251Z**. Trustless Work's contract was built from
[their code at ec41825](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0) and not changed. The bank and the USDC are synthetic, and the fee address is ours, not theirs.

| Contract | Address |
|---|---|
| Adapter | [`CAAW5JHAD3XAQKNGO7CKAFSUIGOBCGUUNQAEGD3MLDPGSLSR4MTHBG2R`](https://stellar.expert/explorer/testnet/contract/CAAW5JHAD3XAQKNGO7CKAFSUIGOBCGUUNQAEGD3MLDPGSLSR4MTHBG2R) |
| PoW Engine | [`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`](https://stellar.expert/explorer/testnet/contract/CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC) |

## A forged receipt is refused, then the bank’s own releases the escrow

Trustless Work escrow [`CBYDQPFV…`](https://stellar.expert/explorer/testnet/contract/CBYDQPFVIOP245PWGOBPVLJFG73SN7LVI4EDPE6ZF7DDNCA2SSIUD7GL), ends **released**. Afterwards the buyer has 299.10 USDC and the seller 1700.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`03dfe383…`](https://stellar.expert/explorer/testnet/tx/03dfe3836182dc31e6aa4d05a8e811c23161280aed7c27fecb28838e651abfa7) | 935,281 |
| `accept` | anyone, on the adapter | [`75fe886e…`](https://stellar.expert/explorer/testnet/tx/75fe886e3b01cabaa1d019b2206632428c08ac485c08f3d12c3a9df128441d83) | 756,055 |
| `fund_escrow` | seller, on Trustless Work | [`9ab423fb…`](https://stellar.expert/explorer/testnet/tx/9ab423fbf14ccd89a4d48607d71a20d17f9f3582247b783b0448c38b3190cd81) | 1,133,294 |
| `prove` | anyone, on the adapter | refused: `BadSignature` |  |
| `prove` | anyone, on the adapter | [`ee841e6f…`](https://stellar.expert/explorer/testnet/tx/ee841e6fe605c3402e852808641500a7f773ac6839f3edc2267f242aef91e261) | 30,821,616 |

## The seller disputes although the pesos came: the receipt resolves it for the buyer

Trustless Work escrow [`CDIKHWZW…`](https://stellar.expert/explorer/testnet/contract/CDIKHWZW7PWOUGQ5EKEUOHPLSUP4X62JUR2YRMKCAN2LATPCYF2JW76I), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1400.00.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`8ae5e0ec…`](https://stellar.expert/explorer/testnet/tx/8ae5e0ec9a7bb088d80c38c32e4f096e83af7ab8a1ed03508570b5827bb90e13) | 935,281 |
| `accept` | anyone, on the adapter | [`7f47d174…`](https://stellar.expert/explorer/testnet/tx/7f47d174ee10416cef6ddf7da7931aaa52c2a1817ab11474253fa88ae0239fef) | 756,055 |
| `fund_escrow` | seller, on Trustless Work | [`339ebcf5…`](https://stellar.expert/explorer/testnet/tx/339ebcf5b036d943ba7eb5fe295459255b96a0186dc5ecd78af89606ccf9da82) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`1855d8ec…`](https://stellar.expert/explorer/testnet/tx/1855d8ecee6fda5d93ef1f994e6d64baa6decabd1d7f0767a9bbcdccf542eaa2) | 898,984 |
| `prove` | anyone, on the adapter | [`cc7f1445…`](https://stellar.expert/explorer/testnet/tx/cc7f144574249f765e52788bac4a3d1ae614a0148a1c58e7412a632ffb18975a) | 30,277,422 |

## Nobody pays: the seller gets the USDC back (two minutes here, so that it fits in a test)

Trustless Work escrow [`CCOT7IVH…`](https://stellar.expert/explorer/testnet/contract/CCOT7IVHUQR7Z3ORPD27YFLHB3MSMO2ENH5C3CV3U6LQQZMCXOOIASQP), ends **resolved**. Afterwards the buyer has 598.20 USDC and the seller 1399.10.

| Call | Who | Result | CPU |
|---|---|---|---|
| `initialize_escrow` | platform, on Trustless Work | [`c0e6670e…`](https://stellar.expert/explorer/testnet/tx/c0e6670e1e43cdf0e25b4da659a753fffd6510c2ae45d6c4fd595d54d3290d6c) | 935,281 |
| `accept` | anyone, on the adapter | [`6b57fc06…`](https://stellar.expert/explorer/testnet/tx/6b57fc0644993b0bd4db36b45d190fdcaf47521acf029d41a081e92f35e927b0) | 756,055 |
| `fund_escrow` | seller, on Trustless Work | [`a8cd0ab4…`](https://stellar.expert/explorer/testnet/tx/a8cd0ab4a97278e2475946eac6602f2a6f0e099d27d4b14b7485f824f2f8563e) | 1,133,294 |
| `dispute_escrow` | seller, on Trustless Work | [`24d2ac6b…`](https://stellar.expert/explorer/testnet/tx/24d2ac6bf36fa9a4965b112ac5f239e8bb5ef0916d1b00fbad6bb276326773ff) | 898,984 |
| `expire` | anyone, on the adapter | refused: `TooEarly` |  |
| `expire` | anyone, on the adapter | [`e0ea7f41…`](https://stellar.expert/explorer/testnet/tx/e0ea7f41af489dbda9a40a9174b96c60a6677f0aba3e3664bf4f46a41b11a41d) | 2,799,101 |
