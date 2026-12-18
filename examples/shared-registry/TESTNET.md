# Three people behind the registry, on Stellar testnet

Recorded by `.github/workflows/shared-registry.yml` at **2026-12-18T17:21:36.460Z**. The people and the bank are invented.

| | |
|---|---|
| This engine | [`CDCKWCJAJJWPCZFQTWGHV7IHLBJBTAPW7NMWXOH3ATACFWVLI4OTH5CS`](https://stellar.expert/explorer/testnet/contract/CDCKWCJAJJWPCZFQTWGHV7IHLBJBTAPW7NMWXOH3ATACFWVLI4OTH5CS) |
| Its code | the same WASM as the live demo's engine, [`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`](https://stellar.expert/explorer/testnet/contract/CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC), SHA-256 `4c775f44f2483261ceb4b328c4e93fc3324caaddacbcbed3cb5f888093b962dc` |
| Its admin | [`GDOXONX3MBDO3SSSG2RFL4XYPGYETXYYNPHVWY62VDPN45O7MUC4MLNU`](https://stellar.expert/explorer/testnet/account/GDOXONX3MBDO3SSSG2RFL4XYPGYETXYYNPHVWY62VDPN45O7MUC4MLNU): needs 2 of 3 signatures, and its own key is off |
| Its guardian | [`GARFV7BSLM43OE2DQJV7BE7UINIBM557T7Q2LM7IHXJLLPCHLXA2ACBV`](https://stellar.expert/explorer/testnet/account/GARFV7BSLM43OE2DQJV7BE7UINIBM557T7Q2LM7IHXJLLPCHLXA2ACBV) |
| Waiting time for a new key | 120 seconds here, so that it fits in a test. Days with real banks |

| Step | Signed by | Result |
|---|---|---|
| Give the admin account three signers and switch its own key off | admin | done, [`10a4d837…`](https://stellar.expert/explorer/testnet/tx/10a4d837bfc6eb8db464d66a38ef90986b733a100d86410de3e4c071d1845466) |
| One person tries to add a bank key | ana | refused: `txBadAuth` |
| Two people add it | ana and bruno | done, [`3c562c5b…`](https://stellar.expert/explorer/testnet/tx/3c562c5b28a65b63a8a18073c7e066015e7a0b211a5278125391407d1923796b) |
| A receipt signed with that key, during the waiting time | anyone | refused: `KeyNotActive` |
| Two people are fooled into adding the forger’s key | bruno and carla | done, [`68f8ffb1…`](https://stellar.expert/explorer/testnet/tx/68f8ffb1c6b0bc7172e6e3e416559341a23bcb62de482bb7fb8ff8a2dd9b1dbe) |
| The guardian sees it waiting and revokes it, alone | guardian | done, [`c5946e62…`](https://stellar.expert/explorer/testnet/tx/c5946e62639ce6a7b31a20affe5c98203ee834f4d26894309625253f439a4bd3) |
| The bank’s receipt, after the waiting time | anyone | verified, `MX_BANXICO` |
| The forger’s receipt | anyone | refused: `UnknownKey` |
| Carla loses her key. The other two put Dario in her place | ana and bruno | done, [`813d5c0f…`](https://stellar.expert/explorer/testnet/tx/813d5c0ff4d0e36273bcdba7f6366803bc6ef60ef4e61983dd7c77ab227f321f) |
| Carla’s old key, together with a good one | ana and carla | refused: `txBadAuth` |

`txBadAuth` is the network's own answer: the transaction never reached the contract, so it has no link.
