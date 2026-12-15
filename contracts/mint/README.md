# Proof-Mint: a peso stablecoin that a stolen key cannot print

**One line:** the token is minted only when Mexico's central bank (Banxico) signs a
receipt (CEP) showing that pesos arrived in the issuer's reserve account. The minted
amount is read from that receipt. If the issuer does not pay a redemption by
SPEI within the deadline, the holder is paid from the issuer's USDC bond.

## Why

In 2026, stablecoins kept being minted without backing because a single key held
the minting power:

| Incident | What happened |
|---|---|
| StablR (EURR/USDR), May 2026 | One key of a 1-of-3 multisig was compromised; 13.5M unbacked tokens; depeg |
| Resolv (USR), Mar 2026 | A minting role had no amount checks; 80M unbacked tokens |
| Paxos (PYUSD), Oct 2025 | 300 trillion minted by mistake; burned after 22 minutes |

Chainlink Secure Mint compares supply with a reserve figure that an oracle
reports. Bitso/Juno MXNB mints automatically after an SPEI deposit, but its own
backend decides. Here, **the bank's signature on each individual deposit** is the
only thing that can mint.

## How Stellar makes it possible

1. The issuer creates the asset and calls `set_admin(<this contract>)` on its SAC.
2. The issuer locks its classic account (master weight 0).

After these two steps, Stellar's own documentation says the token can only be
administered through the contract. No other path to minting exists.

## Flow

| Step | Function | What it checks / does |
|---|---|---|
| Open account | `open_account(user, commit(own CLABE))` | Needs the issuer's KYC approval **and** the user's signature. Returns reference `MNT<id>`. |
| Deposit | (off-chain) | The user sends pesos by SPEI from their own account to the reserve CLABE, writing `MNT<id>` in the concepto. |
| Mint | `mint(id, key_id, cep, sig, salt)` | Anyone can submit. The CEP must show: into the reserve, from the user's own account, the right reference, after the account was opened. The PoW Engine then checks the Banxico RSA signature under an active key labelled `MX_BANXICO` and marks the CEP used for **every** app on the engine. Tokens equal to the CEP amount go to the account owner. |
| Redeem | `redeem(id, units)` | The holder burns tokens. Refused if the bond would not cover all open redemptions (120%). |
| Payout | `prove_payout(rid, key_id, cep, sig, salt)` | CEP of a transfer from the reserve to the holder's account, exact amount, reference `RDM<rid>`, within the SLA. |
| Default | `claim_default(rid)` | Anyone can call after SLA + 1 h. Pays the holder 110% of fair value from the bond and halts minting permanently. |
| Bank keys | in the PoW Engine (`propose_key` / `revoke_key`) | The stablecoin issuer cannot add a "bank" at all. A new engine key only works after its delay (e.g. 7 days), and the engine guardian can revoke it within that time. |

## Tests (synthetic keys and accounts; no real personal data)

- **24 tests**, including a random-history invariant: 40 seeds × 12 steps. Two properties hold throughout:
  - Supply equals proven deposits minus burns.
  - Until a default, the bond covers every open redemption.
- **Mutation testing:** 34 deliberate bugs, all 34 caught, including the PoW Engine wiring. Each survivor of an earlier round pointed to a missing test, which was then added (forged payout signature, payout already used elsewhere).
- **Cost:** `mint` uses about **25.7M CPU**, roughly 26% of the 100M per-transaction limit.

Key results:

| Test | What it shows |
|---|---|
| m01 | Minting works with **no mocked signatures at all**. |
| m03 | The issuer's key, the admin's key and the guardian's key cannot mint or change the SAC admin. |
| m10 | Even a stolen **engine** admin key that registers a fake "bank" key is stopped: the key is not active for 7 days, and the guardian revokes it. |
| m22 | A CEP already used by another app (e.g. the escrow) cannot mint. |
| m23 | Only RS512 proofs from keys labelled `MX_BANXICO` mint; a valid signature under another label or scheme is refused. |
| m04 | A payout from the reserve cannot be passed off as a deposit. |
| m14 | A deposit cannot be passed off as a payout. |
| m05 | A payment from a third party (triangulation) does not mint. |

Run from the repo root: `cargo test --release -p pow_mint` (vectors: `vectors/generate.sh`)

## Known limits (honest)

- **Flows, not balances.** It proves that every token was backed at mint time and that every redemption was paid or covered by the bond. It does not see the reserve account being drained in between. That still needs monthly attestations, as the GENIUS Act requires.
- **Privacy.** The CEP put on-chain contains names, CLABE and RFC. The path forward is a zero-knowledge proof of the RSA signature, using Stellar Protocol 25's BN254 functions. That is not built here.
- **Mexico only for minting.** The engine already verifies UK Open Banking (PS256) signatures and the escrow accepts UK payments; a GBP mint would reuse that rail.
- **Bond rate.** The bond rate is a fixed constructor value. A real system needs a time-locked update or a live MXN feed (Reflector's testnet MXN feed has been stale).
- **Bank key rotation.** When Banxico rotates its certificate, minting pauses for `key_delay` unless the new key is proposed in advance.
