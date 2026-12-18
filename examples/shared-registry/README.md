# Three people behind the bank keys

Whoever adds bank keys to PoW Engine has to be trusted. In the live demo that is one test key. It does not have to be:
the engine's admin is a Stellar account, and a Stellar account can need several signatures. **The contract does not change.**

[`testnet.mjs`](testnet.mjs) deploys a second copy of the demo's engine, with the same WASM, and gives it:

- **An admin with three signers, two of which must sign.** The account's own key is switched off, so no single key can add a bank.
- **A waiting time for every new key.** Two minutes here, so that it fits in a test. Days with real banks.
- **A guardian** who can revoke a key alone, also while it waits.

[`TESTNET.md`](TESTNET.md) has every step with its transaction:

| What happens | Result |
|---|---|
| One person tries to add a bank key | The network refuses the transaction |
| Two people add it | It is registered, and counts only after the waiting time |
| Two people are fooled into adding a forger's key | The guardian revokes it before it ever counts |
| One of the three loses her key | The other two replace her. The engine's address and keys stay the same |

What this does not solve: two dishonest people with a guardian who does not watch can still add a false bank. So the three
should come from different organisations. With real banks, these accounts would belong to people who are named in public.

Run it again from GitHub Actions ([`shared-registry.yml`](../../.github/workflows/shared-registry.yml)). It makes new accounts
and a new contract each time, and does not touch the live demo.
