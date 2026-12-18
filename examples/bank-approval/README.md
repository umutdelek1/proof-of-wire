# Accept a bank's signature in your own contract

The smallest contract that takes a bank-signed document as an approval. It calls PoW Engine on testnet:
`CB7Z3552EN4TK2EADDPZ7X5FCIPUTQFARXD62ONGM6EOSXQALUUYUBUC`.

- **Give the engine's address to the constructor.** Never take it from a caller, who could pass a fake engine.
- **`consume` fails** if no registered key signed these exact bytes, or if your contract already used this document.
- **Check `proof.issuer`.** The registry holds several issuers; accept only the one you mean.
- **Then read the document.** The engine does not know what it says. Check the account, the amount and a reference
  of your own, as [`contracts/escrow`](../../contracts/escrow) does. Put your contract's tag in the reference
  ([`contracts/reference`](../../contracts/reference)), so one payment cannot count in two places.

This example leaves that last step out, so do not release money with it as it is.

```bash
cargo test --release -p bank_approval   # 4 tests, against the real engine and the RSA verifier
```
