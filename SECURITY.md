# Security review

On 16 December 2026 we had the contracts attacked by a separate AI reviewer that had not taken
part in writing them. Its rule was to prove every claim with a test that takes the money.

- **Round 1** found three critical holes in how a receipt was tied to an order. The signature
  checks themselves held.
- **Round 2** attacked the fixes. The critical holes were closed, but one fix had opened a new
  high-severity problem, and several details needed work.
- **Round 3** checked those changes. It found nothing new in the escrow. For the mint it showed how
  little the bond protects against its own issuer, which we now say plainly below.

Everything listed as closed is kept as a test that must now fail to steal
(`contracts/*/src/attacks.rs`, names `a..` and `b..`). The
[Trustless Work adapter](adapters/trustless-work) came later and was **not** part of these reviews. This is **not** a professional audit, and
nothing here has held real money.

## Closed

| Severity | What was possible | What stops it now | Tests |
|---|---|---|---|
| Critical | A seller (or anyone with the receipt) could mark it used in the engine, so the honest buyer could no longer prove the payment | The engine keeps one used-set per app; nobody can mark for another app | a01, a02, b01, b02 |
| Critical | One transfer naming two orders, or the same order number on two independent deployments, could buy both | The reference carries a tag of the contract it pays, and a payment must name exactly one thing (`contracts/reference`) | a03, a04, b06 |
| Critical | UK: two bank documents about one payment could prove two orders | The same rule: both documents name the same single order | a05, a18 |
| High | The mint's admin key could withdraw the whole bond and freeze every holder | Withdrawals are announced more than a week ahead and always leave a floor | b03, m17, m25 |
| High | A SPEI payment made in the evening was read on the wrong day | The calendar date is read, not the SPEI operation date | a07, b08 |
| High, if a bank lets `\|` through | A `\|` in the payment concept could shift the amount field | A CEP must have exactly 46 separators | a06, b08 |
| High (round 2) | A holder the issuer cannot pay could keep the mint halted, and its bond locked, for centavos | Only an account's first default halts, and a halt keeps its first date | b05, m26, m28 |
| Medium (round 2) | A redemption could strand a deposit already on its way | Minting no longer depends on open redemptions | b09 |
| Medium (round 2), if a bank ever re-signs | The same transfer under a new certificate number could mint twice | The mint marks the transfer, not only the document | b10 |
| Low | Huge deadlines, custom tokens with fees, free forced reveals, repeated JSON objects, look-alike references | Deadline cap, Stellar assets only, the challenge bond goes to the buyer, repeats and look-alikes refused | a10, a11, a15, a16, a03 |

## Second look, 17 December 2026

We read every contract line by line again and added randomised tests that compare each contract with
an independent model. No new way to take somebody's money turned up. These gaps did, and are closed:

| Severity | What was wrong | Now | Tests |
|---|---|---|---|
| Medium | The mint's daily cap counted calendar days, so a stolen bank key could mint twice the cap around midnight | It counts this hour and the 24 before it | mint b11, z01 |
| Medium | A claim published no event, so a seller with minutes to answer had nothing to watch. A new bank key published none either, which made its delay pointless | Every step of the escrow, the mint and the key registry is an event | a20, b13, k13 |
| Medium | Nobody paid rent for the engine and its verifier: archived after the network's minimum, 7 days on testnet. The next caller would have paid to restore them | `keep_alive()`, which extends contract instances and WASM code (including the engine's verifier), though not persistent bank-key entries—see Accepted limits | k16, a22, b14 |
| Low | On dust, bonds rounded down to zero and lying was free | Such orders are refused | a19 |
| Low | A mint could be deployed with a bond in its own token, or a deadline that never comes; an escrow with windows that overflow | Refused at deployment | b12, a21 |
| Low | Admin and guardian could never be replaced, and no contract showed its settings | `set_roles`, signed by both; `config()` on all three | k15 |
| Low | When one account held two roles (admin and guardian, or issuer and depositor), the call asked it to sign twice and always failed | It signs once | k18, b15 |
| Test gap | The RS512 Wycheproof suite ran on an older build of the verifier, not on the deployed one | It runs on the deployed one, with the same result: 257 of 257 | verifier harness |

What the randomised tests covered, with no disagreement left:
- **Escrow:** 420,000 calls. Every token accounted for after each one, and no order stuck.
- **Mint:** 80,000 calls. Supply always equal to proven deposits minus burns, and every default paid in full.
- **UK bank JSON:** 3,000,000 random and damaged documents, compared with a general JSON parser.
- **RSA verifier:** 20,000 valid, forged and badly padded signatures, compared with OpenSSL, with memory checks on (`tools/compare_openssl.py 20000 --sanitize`).

## Accepted limits

Those with a test are pinned by one named `l..`.

- **The engine's admin and guardian are trusted.** The admin registers bank keys behind a delay;
  the guardian can revoke one at once. Revoking a *genuine* key while a dispute or redemption is
  open makes the honest side lose it (l08, l07). On testnet the delay is 0 and the admin is one key.
  A [second copy of the engine](examples/shared-registry) ran with a delay and an admin that needs two of three signatures.
- **A buyer must check the seller's account before paying** (l15). The order holds only a hash of it.
  `pays_to` answers the question; a buyer who skips it can pay an account no receipt will match.
- **Every registered bank is believed about every account.** In Mexico the receiving bank signs the
  receipt. The contracts check that a registered key signed it, not that the key belongs to the bank
  that holds the account. One dishonest or hacked registered bank could sign false receipts for
  accounts elsewhere. Register few banks, and revoke fast.
- **The mint's bond deters its issuer; it does not protect holders from a dishonest one.** It is paid
  out first come, first served, and the floor limits only `withdraw_bond`. An issuer who redeems
  through a friend and does not pay can take most of it within the SLA, without notice (l11). At the
  floor it is worth about a tenth of the circulation (l10). The same issuer also holds the peso
  reserve. What the mint does stop is creating tokens without a deposit. It cannot see
  the issuer take the same pesos out of the reserve and deposit them again.
- **The payer is the account the buyer declared, not a verified person** (l09). It stops a
  surprise third-party payment. It does not stop a scammer who knows the victim's account in advance.
- **Use only the published contract addresses, and one mint per reserve account.** The reference
  tag is 10 letters (`26^10 ≈ 1.41 × 10^14 ≈ 2^47` values, 47 bits) and prevents accidents, not a
  determined grind. An attacker who chooses both contract addresses can match two tags in under a
  second on a laptop (`~2^23.8` candidates by the birthday bound). Even against a single
  already-published contract, finding a colliding address takes `~2^47` (`1.41 × 10^14`) candidates
  (2 SHA-256 hashes plus strkey encoding each)—as a rough back-of-the-envelope estimate, at an
  assumed `5–10 × 10^9` candidates/s per rented GPU (~10–20 GH/s SHA-256) and ~$0.50–$1/GPU-hour,
  that is roughly 4–8 GPU-hours (~$2–$8, order of a few to ten USD)—after which one payment can
  count in both, or block `accept()` on the Trustless Work adapter. Holders should check that no
  other mint uses the same reserve CLABE.
- **Write the reference and nothing else.** Extra text that looks like a second reference makes the
  payment unprovable. A seller should release only for the exact reference, alone.
- **Sellers need the 2% challenge bond at hand.** Without it they cannot dispute a false claim.
- **UK `ACSC` means settled on the payer's side** (l12). Many banks never send more.
- **Ten minutes of clock slack** on each side of an order's window (l14).
- **One deposit above the daily cap can never mint** (l04). Publish the cap as the largest deposit.
- **The mint issuer must check a depositor's account before approving it.** A redemption it cannot
  pay and prove is a default, paid from the bond.
- **Someone must be watching.** A seller who misses the challenge window loses to a false claim; a
  buyer who misses the reveal window loses the tokens, the bond and the payment.
- **Other apps on the engine must bind payments themselves.** The engine only says who signed the
  bytes. An app that ignores the reference rule can accept a payment that also paid for an order here.
- **`keep_alive()` covers contract instances and code, not persistent bank keys.** In `PoW Engine`,
  `keep_alive()` extends the instance and WASM code TTL of the engine and its RSA verifier, not
  persistent `DataKey::Key` entries. Registered keys are bumped only at `propose_key` and are
  archived after `max_ttl` until restored by a transaction.
- **Token issuers can freeze accounts or claw back balances.** Stellar Asset Contracts inherit the
  classic asset's issuer flags (`AUTH_REVOCABLE`, `AUTH_CLAWBACK_ENABLED`). A clawback on funds
  held by `PoW Escrow` or the `PoW Mint` bond breaks contract accounting and can cause payouts or
  default claims to fail. In `PoW Escrow`, a frozen or unreceivable recipient account no longer
  blocks settlement—the unpaid amount is recorded as a pending balance and pulled later with
  `withdraw`—but clawback remains a trust assumption on the asset issuer.
