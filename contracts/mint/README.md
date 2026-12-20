# PoW Mint: a peso stablecoin that a stolen key cannot print

**One line:** the token is minted only when the bank that received the pesos signs a
receipt (CEP, published by Banco de México) showing that pesos arrived in the issuer's reserve account. The minted
amount is read from that receipt. If the issuer does not pay a redemption by
SPEI within the deadline, the holder is paid from the issuer's USDC bond. The bond is a deterrent,
not full cover: see Known limits.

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
| Open account | `open_account(user, commit(own CLABE))` | Needs the issuer's KYC approval **and** the user's signature. The issuer must check that the commitment opens to an account it can pay. `deposit_reference(id)` is what the depositor writes. |
| Deposit | (off-chain) | The user sends pesos by SPEI from their own account to the reserve CLABE, writing that reference in the concepto, and no other. |
| Mint | `mint(id, key_id, cep, sig, salt)` | Anyone can submit. The CEP must show: into the reserve, from the user's own account, the right reference, after the account was opened. The PoW Engine then checks the bank's RSA signature under an active key labelled `MX_BANXICO` and marks the CEP used. Refused above the daily cap, or if the bond does not back a tenth of the circulation. Tokens equal to the CEP amount go to the account owner. |
| Redeem | `redeem(id, units)` | The holder burns tokens. Refused if the bond would not cover all open redemptions (120%). |
| Payout | `prove_payout(rid, key_id, cep, sig, salt)` | CEP of a transfer from the reserve to the holder's account, exact amount, reference `payout_reference(rid)`, within the SLA. |
| Default | `claim_default(rid)` | Anyone can call after SLA + 1 h. Pays the holder from the bond: 110% of fair value the first time, 100% after that. An account's first default halts minting. |
| Resume | `resume()` | Admin, at least 7 days after the halt, with the bond at or above its floor, which covers every open redemption in full. Minting still needs real deposits. |
| Bond | `announce_withdrawal(amount)`, then `withdraw_bond(to, amount)` | Admin. Notice = SLA + 1 h + 7 days, valid for one week, one use. Never below `bond_floor()`: full cover (120%) for open redemptions plus 10% of the cover for the tokens in circulation. |
| Bank keys | in the PoW Engine (`propose_spei_key` / `revoke_key`) | Each SPEI key is scoped to the bank of the destination CLABE. For deposits this is the reserve bank. For redemptions this is the recipient's bank. Registration follows the Engine's activation delay and certificate validity window. The guardian can revoke a key immediately. |

## Tests (synthetic keys and accounts; no real personal data)

- **50 tests**: 28 in `test.rs`, 17 in `attacks.rs` from the two reviews ([`SECURITY.md`](../../SECURITY.md)), 1 in `fuzz.rs`, and 4 in `edge.rs` (SAC error-code separation and known limits). One of them (m20) runs random histories, 40 seeds × 12 steps. Two properties hold throughout:
  - Supply equals proven deposits minus burns.
  - Until a default, the bond covers every open redemption.
- **Mutation testing:** before the review, 34 deliberate bugs, all caught; after it, 26 new ones on the changed code, all caught. Each survivor of an earlier round pointed to a missing test, which was then added (forged payout signature, payout already used elsewhere).
- **Cost:** `mint` uses about **29M CPU** on testnet, about 7% of the 400M per-transaction limit (testnet, Stellar Lab, 16 December 2026).

Key results:

| Test | What it shows |
|---|---|
| m01 | Minting works with **no mocked signatures at all**. |
| m03 | The issuer's key, the admin's key and the guardian's key cannot mint or change the SAC admin. |
| m10 | Even a stolen **engine** admin key that registers a fake "bank" key is stopped: the key is not active for 7 days, and the guardian revokes it. |
| m22, b02 | One receipt mints once, and nobody else can use it up first. |
| b03, m17 | `withdraw_bond` needs notice and leaves the floor. |
| b05 | A holder the issuer cannot pay can halt the mint once, not for ever. |
| b10 | A receipt that the bank signs again with a new certificate does not mint again. |
| b11 | The daily cap holds for any 24 hours. Counted per calendar day, it allowed twice the cap around midnight. |
| b12 | A mint whose bond is its own token, or whose deadline never comes, cannot be deployed. |
| z01 | Random histories against an independent model: supply equals proven deposits minus burns, every default is paid in full from the bond, and no 24 hours exceed the cap. Run longer with `FUZZ=1000`. |
| m23 | Only RS512 proofs from keys labelled `MX_BANXICO` mint; a valid signature under another label or scheme is refused. |
| m04 | A payout from the reserve cannot be passed off as a deposit. |
| m14 | A deposit cannot be passed off as a payout. |
| m05 | A payment from a third party (triangulation) does not mint. |

Run from the repo root: `cargo test --release -p pow_mint` (vectors: `vectors/generate.sh`)

## Known limits (honest)

- **The same pesos can come round again.** An issuer can pay into the reserve from its own account, mint, take the pesos out of the reserve unseen, and repeat. What stops a stolen admin key does not stop a dishonest issuer.
- **Only approved accounts redeem.** Anyone can hold the token, but pesos go only to an account opened with the issuer's approval.
- **While minting is halted, a deposit on its way waits.** That is a week at least.
- **Flows, not balances.** It proves that every token was backed at mint time and that every redemption was paid or covered by the bond. It does not see the reserve account being drained in between. That still needs monthly attestations, as the GENIUS Act requires.
- **Privacy.** The CEP put on-chain contains names, CLABE and RFC. The path forward is a zero-knowledge proof of the RSA signature, using Stellar Protocol 25's BN254 functions. That is not built here.
- **Mexico only for minting.** The engine already verifies UK Open Banking (PS256) signatures and the escrow accepts UK payments; a GBP mint would reuse that rail.
- **Bond rate.** The bond rate is a fixed constructor value. A real system needs a time-locked update or a live MXN feed (Reflector's testnet MXN feed has been stale).
- **The bond is a deterrent, not full cover.** It is paid out first come, first served. A dishonest issuer can redeem through a friend, not pay, and take most of it within the SLA without announcing anything (test l11); the floor limits only `withdraw_bond`. At its floor it is worth about a tenth of the circulation. An issuer who announces, withdraws the rest and then stops paying leaves holders with roughly 12% (test l10). If every holder redeems at once, they are served in turns as the bond frees up.
- **One mint per reserve account.** Two mints that share a reserve CLABE could be deployed with the same reference tag, and one deposit would then count in both. Holders should check.
- **Two identical deposits in the same second count once.** The CEP string has no field that tells them apart.
- **One deposit above the daily cap can never mint.** Publish the cap as the largest deposit. The cap counts this hour and the 24 before it, so a full cap frees up after at most 25 hours.
- **Bank key rotation.** When the reserve's bank rotates its certificate, minting pauses for `key_delay` unless the new key is proposed in advance. A payout is proven with a receipt signed by the holder's bank, so that bank's key must be registered too, or an honest payout counts as a default.
- **Bond token issuer privileges.** If the bond asset (e.g. USDC) has `AUTH_CLAWBACK_ENABLED` or `AUTH_REVOCABLE`, its issuer can claw back bond funds or freeze accounts, which breaks the contract's accounting and can prevent default payouts.
