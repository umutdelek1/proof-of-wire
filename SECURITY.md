# Security review

On 16 December 2026 we had the contracts attacked by a separate AI reviewer that had not taken
part in writing them. Its rule was to prove every claim with a test that takes the money.

- **Round 1** found three critical holes in how a receipt was tied to an order. The signature
  checks themselves held.
- **Round 2** attacked the fixes. The critical holes were closed, but one fix had opened a new
  high-severity problem, and several details needed work.

Everything listed as closed is kept as a test that must now fail to steal
(`contracts/*/src/attacks.rs`, names `a..` and `b..`). This is **not** a professional audit, and
nothing here has held real money.

## Closed

| Severity | What was possible | What stops it now | Tests |
|---|---|---|---|
| Critical | A seller (or anyone with the receipt) could mark it used in the engine, so the honest buyer could no longer prove the payment | The engine keeps one used-set per app; nobody can mark for another app | a01, a02, b01, b02 |
| Critical | One transfer naming two orders, or the same order number on two deployments, could buy both | The reference carries a tag of the contract it pays, and a payment must name exactly one thing (`contracts/reference`) | a03, a04, b06 |
| Critical | UK: two bank documents about one payment could prove two orders | The same rule: both documents name the same single order | a05, a18 |
| High | The mint's admin key could withdraw the whole bond and freeze every holder | Withdrawals are announced more than a week ahead and always leave a floor | b03, m17, m25 |
| High | A SPEI payment made in the evening was read on the wrong day | The calendar date is read, not the SPEI operation date | a07, b08 |
| High, if a bank lets `\|` through | A `\|` in the payment concept could shift the amount field | A CEP must have exactly 46 separators | a06, b08 |
| High (round 2) | A holder the issuer cannot pay could keep the mint halted, and its bond locked, for centavos | Only an account's first default halts, and a halt keeps its first date | b05, m26, m28 |
| Medium (round 2) | A redemption could strand a deposit already on its way | Minting no longer depends on open redemptions | b09 |
| Medium (round 2), if Banxico ever re-signs | The same transfer under a new certificate number could mint twice | The mint marks the transfer, not only the document | b10 |
| Low | Huge deadlines, custom tokens with fees, free forced reveals, repeated JSON objects, look-alike references | Deadline cap, Stellar assets only, the challenge bond goes to the buyer, repeats and look-alikes refused | a10, a11, a15, a16, a03 |

## Accepted limits

Those with a test are pinned by one named `l..`.

- **The engine's admin and guardian are trusted.** The admin registers bank keys behind a delay;
  the guardian can revoke one at once. Revoking a *genuine* key while a dispute or redemption is
  open makes the honest side lose it (l08, l07). On testnet the delay is 0.
- **The mint's bond is worth about a tenth of the circulation at its floor** (l10). It deters; it
  does not make holders whole if the issuer walks away.
- **The payer is the account the buyer declared, not a verified person** (l09). It stops a
  surprise third-party payment. It does not stop a scammer who knows the victim's account in advance.
- **Use only the published contract addresses, and one mint per reserve account.** The reference
  tag prevents accidents. Someone who deploys contracts on purpose until two tags match can undo it.
- **UK `ACSC` means settled on the payer's side** (l12). Many banks never send more.
- **Ten minutes of clock slack** on each side of an order's window (l14).
- **One deposit above the daily cap can never mint** (l04). Publish the cap as the largest deposit.
- **The mint issuer must check a depositor's account before approving it.** A redemption it cannot
  pay and prove is a default, paid from the bond.
- **Someone must be watching.** A seller who misses the challenge window loses to a false claim; a
  buyer who misses the reveal window loses the tokens, the bond and the payment.
- **Other apps on the engine must bind payments themselves.** The engine only says who signed the
  bytes. An app that ignores the reference rule can accept a payment that also paid for an order here.
