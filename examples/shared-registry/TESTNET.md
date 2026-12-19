# Three people behind the registry, on Stellar testnet

Recorded by `.github/workflows/shared-registry.yml` at **2026-12-19T10:18:41.772Z**. The people and the bank are invented.

| | |
|---|---|
| This engine | [`CBHSQGV5X7L57CILS74AP43AM545D6HNHWIPYMEPG467X7IPTG6D6NQ6`](https://stellar.expert/explorer/testnet/contract/CBHSQGV5X7L57CILS74AP43AM545D6HNHWIPYMEPG467X7IPTG6D6NQ6) |
| Its code | the same WASM as the live demo's engine, [`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`](https://stellar.expert/explorer/testnet/contract/CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC), SHA-256 `4c775f44f2483261ceb4b328c4e93fc3324caaddacbcbed3cb5f888093b962dc` |
| Its admin | [`GAMQ4QRO6BBXHXMVJA5XFWV6KNO7HWAFNVT5Y6R3YNUBAHFNX7NGER4Y`](https://stellar.expert/explorer/testnet/account/GAMQ4QRO6BBXHXMVJA5XFWV6KNO7HWAFNVT5Y6R3YNUBAHFNX7NGER4Y): needs 2 of 3 signatures, and its own key is off |
| Its guardian | [`GCZAGOQHMPM2JMCKVHWIIXXOXVRO27ZCCKGNRET7LUGWD2SNRY2ZIK3V`](https://stellar.expert/explorer/testnet/account/GCZAGOQHMPM2JMCKVHWIIXXOXVRO27ZCCKGNRET7LUGWD2SNRY2ZIK3V) |
| Waiting time for a new key | 120 seconds here, so that it fits in a test. Days with real banks |

| Step | Signed by | Result |
|---|---|---|
| Give the admin account three signers and switch its own key off | admin | done, [`1f573114…`](https://stellar.expert/explorer/testnet/tx/1f573114c2ec7ac540b4d72806c2db4349daa0ceb1b5c2e42d6426a36ed255b3) |
| One person tries to add a bank key | ana | refused: `txBadAuth` |
| Two people add it | ana and bruno | done, [`313f09c7…`](https://stellar.expert/explorer/testnet/tx/313f09c78f1499bfd6916d3df96805b5e260f0a2e4ca5f5810e5038c44502b20) |
| A receipt signed with that key, during the waiting time | anyone | refused: `KeyNotActive` |
| Two people are fooled into adding the forger’s key | bruno and carla | done, [`ef1cc3a1…`](https://stellar.expert/explorer/testnet/tx/ef1cc3a1727c46ebdb5dbbb68021dd04b6396688048461bb84f282210aa4d8af) |
| The guardian sees it waiting and revokes it, alone | guardian | done, [`97fc9f25…`](https://stellar.expert/explorer/testnet/tx/97fc9f25218c9f3e5cb97009b9dcfd3fb717263e9c9de2d429c5f95721f1e93d) |
| The bank’s receipt, after the waiting time | anyone | verified, `MX_BANXICO` |
| The forger’s receipt | anyone | refused: `UnknownKey` |
| Carla loses her key. The other two put Dario in her place | ana and bruno | done, [`c2acc412…`](https://stellar.expert/explorer/testnet/tx/c2acc412f0c90ef7b577d7cf62fb1eb36a5c967d5c70cebee62d6ed8129c7e97) |
| Carla’s old key, together with a good one | ana and carla | refused: `txBadAuth` |

`txBadAuth` is the network's own answer: the transaction never reached the contract, so it has no link.
