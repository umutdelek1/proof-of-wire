# PoW and Pacto compatibility canary

This lab uses the existing PoW adapter, synthetic documents and a local Soroban host. It does not deploy an adapter or change the Pacto application. The V2 digest and reservation policy are executable models. The canary still uses the deployed adapter's V1 terms ABI.

## Roles and funding

- The economic seller signs funding against the agreed Trustless Work escrow snapshot. In this canary the seller is also `service_provider`, satisfying the existing adapter's `ready` check without giving the seller the platform role. The buyer stays the receiver. A PoW trade in Pacto would use explicit economic participants for UI and wallet checks, independently of its standard Pacto role mapping.
- A platform controller with no update route locks the single milestone. The adapter holds approver, release signer and dispute resolver. Both seller and buyer can open a dispute through their own upstream roles. The adapter settles against the pinned V1 terms. The local canary covers a seller confirmation, proof despite seller silence, and each party opening a dispute.
- Before integrating the V2 digest, a production adapter needs a seller-authorized funding/activation record for the exact terms and asset. An arbitrary transfer into a Trustless Work escrow must not activate a PoW trade. Initialization, funding identity, fee recipient, sole milestone and allowed WASM hash need to be bound at activation. The V1 adapter does not enforce that new activation record.

## Byte format

Encode `proof-of-wire:tw-terms` in ASCII, followed by one NUL byte and the unsigned two-byte version `0002`. The remaining fields appear in this order with no variable-length entries:

| Fields | Encoding |
|---|---|
| Network ID, adapter, escrow, token, platform | Five 32-byte values. The network ID is Stellar's SHA-256 of the network passphrase. The other four are decoded contract IDs. |
| Seller, buyer, fee recipient | Three 33-byte values. The first byte is `0` for a classic account or `1` for a contract, followed by its 32-byte ID. |
| Payee commitment, payer commitment | Two 32-byte values. |
| Fiat currency | Three ASCII bytes, `MXN`. |
| Gross, net, fiat amount in minor units | Three unsigned 64-bit integers. |
| Fee rate | Unsigned 16-bit basis points. |
| Accept-by, pay-from, pay-by, prove-by | Four unsigned 64-bit Unix timestamps in seconds. |
| Proof policy, settlement mode | Unsigned 32-bit policy identifier and unsigned 8-bit mode. The canary model uses mode 1 for confirm-or-prove and 2 for proof-required. |

All integers are big-endian. SHA-256 covers the 414 bytes including the domain and version. The shared synthetic vector records the bytes on its first line and the digest on its second line. Rust and TypeScript compare both lines and change each field independently. The codec alone does not authorize a trade. Activation must validate identities, timing, amounts, and the selected policy. The first policy fixes platform fee at zero and derives net from the pinned rounding rule for a 30 bps Trustless Work fee.

## Reservation and payout model

Returning the buyer bond prevents an automatic penalty when a legitimate bank document arrives late. Its deterrent is limited to the buyer's temporary capital cost. The model instead caps active reservations and total committed principal per seller and allows one outstanding reservation per buyer/seller pair. Apply these limits atomically and require an expiring seller-authorized quote before a new reservation. Multiple wallets can bypass a per-buyer limit. They still share the seller's caps. The model does not implement ledger storage or wallet identity.

Hybrid confirm-or-prove gives the buyer the same proof path if the seller stays silent. Proof-required mode only accepts a valid proof. At the cutoff, a timely proof produces the buyer's principal plus returned bond. After the cutoff the model awards the seller their principal and returns the bond to the buyer. A paid transfer with a late CEP requires explicit off-chain reconciliation. The model never treats silence as evidence or reopens a terminal payout.

## Reproduce

From this directory, run the independent codec and policy tests:

```powershell
node --experimental-strip-types --test terms.test.ts
cargo test --locked
```

Build upstream Trustless Work at [`ec4182547a0258d4f81694fa596ab90c11a06bd0`](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar/tree/ec4182547a0258d4f81694fa596ab90c11a06bd0) with `stellar contract build --package escrow`. In the PoW repository root set `TW_WASM` to the absolute path of the resulting `escrow.wasm`, then run:

```powershell
cargo test --locked --release -p pow_trustless_work pacto_ -- --ignored
```

The canary requires upstream WASM and refuses to substitute the stand-in. It checks seller funding, mismatched terms, unauthorized funding, a frozen milestone set, and that the old Pacto mapping with buyer as service provider fails readiness when the platform role is frozen.

## CEP and ZK boundary

The next privacy measurement depends on an authorized CEP profile with known signed bytes, signature algorithm and bank scope. BOLT supplies a technical comparison in Noir for PS256 Open Banking payloads, with a service for certificate and OCSP processing. Its product path initiates bank payments and consumes the resulting records. The PoW experiment starts from user-obtained SPEI CEPs and binds a payment to a particular escrow outcome and token delivery on Stellar. The shared idea of bank-signed payment evidence already exists. [BOLT technical design](https://hackmd.io/TFXQ5VeNRVWy38JNUOA_Ww) · [Noir implementation](https://github.com/attested-frontiers/openbanking.nr-circuit) · [BOLT server](https://github.com/attested-frontiers/openbanking.nr-server)

A privacy spike should first bind the same accepted fields and policy digest as direct verification, then measure prover time and memory with synthetic profiles and verifier CPU, transaction bytes and fee using an existing [Soroban verifier](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier). This canary contains no CEP circuit or measured private-proof cost.
