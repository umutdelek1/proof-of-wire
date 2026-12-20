# Architecture

How Proof of Wire is built, and why. The [main README](../README.md) says what it is for, and
[`SECURITY.md`](../SECURITY.md) what can still go wrong.

**Contents:** [The parts](#the-parts) · [A disputed order](#a-disputed-order) · [Mint and redeem](#mint-and-redeem) ·
[What is read from a bank document](#what-is-read-from-a-bank-document) · [What is on-chain](#what-is-on-chain) ·
[One payment, one use](#one-payment-one-use) · [Who is trusted](#who-is-trusted) · [Decisions](#decisions) ·
[Functions](#functions) · [Errors](#errors) · [The site](#the-site)

## The parts

```mermaid
flowchart TB
  subgraph apps ["Apps: what does the document say?"]
    X[PoW Escrow]
    M[PoW Mint]
    A[Trustless Work adapter]
    Y[Your contract]
  end
  subgraph core ["Engine: who signed it?"]
    E[PoW Engine<br/>key registry, used documents]
    V[RSA verifier<br/>9.5 KB of WASM, from C]
    H[Host functions<br/>sha256, secp256k1, secp256r1]
  end
  X -- consume --> E
  M -- consume --> E
  A -- consume --> E
  Y -- consume --> E
  E --> V
  E --> H
  X -- transfer --> T[Stellar assets, such as USDC]
  M -- "mint and burn, as the asset's admin" --> S[The peso stablecoin]
```

| Part | Does | Does not |
|---|---|---|
| [Engine](../contracts/engine/src/lib.rs) | Checks a signature against a registered key, and marks the document as used by the calling app | Read the document |
| [Verifier](../verifier/cepverify256.c) | RSA-2048 with PKCS#1 v1.5 (SHA-256, SHA-512) and PSS (SHA-256) | Keep any state |
| [Escrow](../contracts/escrow/src/lib.rs) | Holds the tokens and bonds, reads SPEI receipts and UK payment responses, settles orders | Know who a person is |
| [Mint](../contracts/mint/src/lib.rs) | Mints against a signed deposit, tracks redemptions, pays defaults from the bond | See the issuer's bank balance |
| [Trustless Work adapter](../adapters/trustless-work) | Approves, releases and resolves an escrow of theirs, by the bank's signature | Hold any money |
| [Reference](../contracts/reference/src/lib.rs) | A small library, used by all three apps, for the text that a payment must carry | |

## A disputed order

```mermaid
sequenceDiagram
  actor S as Seller
  actor B as Buyer
  participant X as PoW Escrow
  participant E as PoW Engine
  participant K as Bank
  S->>X: open: tokens, price, hash of own account
  B->>X: take: 20% bond, hash of own account
  B->>X: pays_to (simulated): is this the account to pay?
  B->>K: bank transfer, with the order's reference
  K-->>B: signed payment record
  B->>X: claim: sha256 of the record
  S->>X: challenge: 2% bond
  B->>X: prove: record, signature, salt
  X->>X: same hash? account, payer, amount, reference, time?
  X->>E: consume(record, signature)
  E-->>X: signed by key K, label MX_BANXICO
  X->>B: tokens, own bond, seller's bond
```

Without the `challenge`, the order ends at `confirm` or, after the window, at `finalize`. The record is then never
published. Anyone can call `prove` and `finalize`, so neither side can stall an order by going away.

## Mint and redeem

```mermaid
sequenceDiagram
  actor U as Holder
  participant M as PoW Mint
  participant K as Bank
  actor I as Issuer
  I->>M: open_account, signed by issuer and holder
  U->>K: pesos to the reserve account, with the account's reference
  K-->>U: signed receipt
  U->>M: mint: receipt, signature, salt
  M->>U: tokens, as many as the receipt says
  U->>M: redeem: burns tokens
  I->>K: pesos to the holder, with the redemption's reference
  I->>M: prove_payout: signed receipt
  Note over U,I: No proof in time? claim_default pays the holder from the issuer's USDC bond
```

The mint contract is the admin of the Stellar asset, and the issuer's classic account is locked. So there is no other way
to create tokens. A daily cap limits the damage if a bank key is ever stolen.

## What is read from a bank document

| Question | SPEI receipt (CEP), a line of fields split by `\|` | UK payment response, JSON signed as a JWS |
|---|---|---|
| Who was paid? | Beneficiary's CLABE | `Data.Initiation.CreditorAccount` |
| Who paid? | Sender's CLABE | `Data.Debtor` or `Data.Initiation.DebtorAccount` |
| How much? | Amount, to the centavo | `Data.Initiation.InstructedAmount`, in GBP, to the penny |
| What for? | Payment concept | The remittance reference, in the v3.1 or v4 place |
| When? | Calendar date and time of the credit | `Data.StatusUpdateDateTime` |
| Is it final? | A receipt exists only for a credited transfer | `Data.Status` is a completed settlement |
| Signed with | RS512 | PS256 |

Both readers are strict. A field too many, a key that appears twice, an escaped value or bytes after the end make the
document `Malformed`. Otherwise a payer could write text that looks like a field.

## What is on-chain

| Data | When | Visible to everyone |
|---|---|---|
| Order: parties' Stellar addresses, amounts, deadline, state | From `open` | Yes |
| Bank accounts of both sides | Only as `sha256(salt ‖ account)` | No, unless the document is shown |
| Bank document | Only its `sha256`, from `claim` | No |
| Bank document, in full | In `prove`, `mint` and `prove_payout` | **Yes**, in the transaction: names, accounts, tax numbers |
| Bank keys: key, label, start time | From `propose_key` | Yes |
| Used documents | Per app, by hash | Yes |

## One payment, one use

A payment must carry one reference, such as `BYBEUFHZZIWSC2`:

| Part | Example | Meaning |
|---|---|---|
| Prefix | `BYB` | Escrow order. `MNT` is a mint deposit, `RDM` a redemption |
| Tag | `EUFHZZIWSC` | Ten letters from the contract's own address |
| Number | `2` | The order in that contract |

A payment that carries two references pays for nothing. The engine also marks each document as used, per app, so
one app cannot use up a document before another. The mint marks the transfer itself too, in case a bank signs its
receipt again with a new certificate.

## Who is trusted

| Who | Can | Cannot |
|---|---|---|
| Engine admin | Propose bank keys, which start after a delay. Revoke keys | Skip the delay, change the label of a live key, upgrade the contract |
| Engine guardian | Revoke a key at once | Add one |
| A registered bank | Sign a false document that the apps would believe | Move funds by itself: the document must name the order |
| Mint issuer | Approve accounts, announce and take what the bond has above its floor | Mint, or change the asset's admin |
| Whoever deployed the escrow | Nothing. It has no admin | |
| This website | Show things wrongly, as any site can | Move funds: every step is signed by a key in the visitor's browser or wallet |

## Decisions

| Decision | Why | Price |
|---|---|---|
| Check RSA in our own WASM | The Mexican and UK banks' signatures are RSA, and the network has no native RSA | About 25M CPU per check, 6% of what a testnet transaction may use |
| Show the document only in a dispute | Privacy, and an undisputed `finalize` costs about 26× less CPU on testnet (1.09M vs 28.59M for SPEI `prove`; 7.8× across the whole order, 4.19M vs 32.80M) | A seller who does not watch can lose to a false claim. `strict` orders turn that round |
| Both sides post a bond | A false claim and a false dispute must both cost money | The buyer needs 20% more at hand, the seller 2% |
| The engine does not read documents | New uses need no change to the code that checks signatures | Each app must bind the payment to itself, with the reference |
| Keys start after a delay, with a separate guardian | A stolen admin key is noticed before it works | A new bank key cannot be used on the same day |
| No contract can be upgraded | Nobody can change the rules of an open order | A fix needs a new deployment |
| Stellar assets only | Their code is the network's own: no transfer fee, no call back | Other token contracts are refused |
| No backend | There is no server that must be trusted or kept alive | The site reads the network directly, and waits when testnet is slow |

## Functions

**PoW Engine**

| Function | Who | Does |
|---|---|---|
| `propose_key(scheme, issuer, material, r2)` | Admin | Registers a bank key, active after the delay |
| `revoke_key(by, key_id)` | Admin or guardian | Stops a key at once |
| `set_roles(admin, guardian)` | Both together | Hands the roles over |
| `verify(key_id, signed, sig)` | Anyone | Checks a signature, changes nothing |
| `consume(app, key_id, signed, sig)` | An app | Checks it and marks the document used by that app |
| `key`, `used`, `config` | Anyone | Read the registry |

**PoW Escrow**

| Function | Who | Does |
|---|---|---|
| `open(seller, token, amount, minor, rail, payee_commit, deadline, strict)` | Seller | Locks the tokens |
| `take(id, buyer, payer_commit)` | Buyer | Posts the bond |
| `claim(id, cep_hash)` | Buyer | Says "I paid", with the document's hash |
| `confirm(id)` | Seller | Releases at once |
| `challenge(id)` | Seller | Disputes, within the window |
| `prove(id, key_id, msg, sig, salt)` | Anyone | Shows the document. Valid: the buyer is paid |
| `finalize(id)` | Anyone | Ends an order whose window is over |
| `refund(id)` | Anyone | Returns an order nobody took, or nobody claimed |
| `withdraw(to, token, amount)` | Recipient (`to`) | Pulls a pending payout—all with `None`, or a partial `Some(amount)`—that could not be delivered directly at settlement |
| `reference`, `pays_to`, `get`, `owed`, `proven`, `config` | Anyone | Read an order, pending balance, or proof status |

**PoW Mint**

| Function | Who | Does |
|---|---|---|
| `open_account(user, payer_commit)` | Issuer and user | Links a user to the hash of their bank account |
| `mint(account, key_id, msg, sig, salt)` | Anyone | Mints what the signed receipt says, to the account's owner |
| `redeem(account, units)` | Holder | Burns tokens and starts the issuer's deadline |
| `prove_payout(rid, key_id, msg, sig, salt)` | Anyone | Closes the redemption with the bank's receipt |
| `claim_default(rid)` | Anyone | After the deadline, pays the holder from the bond |
| `post_bond`, `announce_withdrawal`, `withdraw_bond`, `resume` | Anyone for the first, issuer for the rest | Manage the bond |
| `stats`, `bond_floor`, `halted`, `account`, `redemption`, `config` | Anyone | Read the mint |

All three also have `keep_alive()`, which extends contract instance and code TTL. In the engine, it
also extends the RSA verifier's instance and code. Registered bank keys have their own persistent
TTL. The engine renews a key after successful `consume`, and anyone can renew it with
`keep_key_alive(key_id)`.

## Errors

Escrow, Mint and the Trustless Work adapter start their error codes at `101` so they never collide
with Stellar Asset Contract (SAC) errors (`1–13`).

| Name | Escrow | Mint | Means |
|---|---|---|---|
| `NotFound` | 101 | 101 | No such order, account or redemption |
| `WrongState` | 102 | | The order is not at this step, or the receipt was already used here |
| `UnknownBankKey` | 103 | 103 | No such key, or its label or scheme is not the one this rail accepts |
| `BankKeyNotActive` | 104 | 104 | The key's delay is not over |
| `BadSignature` | 105 | 105 | The bank did not sign these bytes |
| `Malformed` | 106 | 106 | Not a document of this format |
| `WrongBeneficiary` | 107 | 107 | Paid to another account |
| `WrongAmount` | 108 | 108 | Not the exact amount |
| `MissingReference` | 109 | 109 | Does not name this order, or names something else too |
| `PaymentBeforeTake`, `PaymentBeforeRequest` | 110 | 110 | An older payment |
| `PaymentTooLate` | 111 | 113 | Paid after the deadline |
| `PaymentInFuture` | | 111 | Dated later than now |
| `TooEarly`, `TooLate` | 112, 113 | | Outside the window for this step |
| `CepAlreadyUsed` | | 112 | This transfer was minted before |
| `HashMismatch` | 114 | | Not the document that was claimed |
| `SlaNotOver` | | 114 | The issuer still has time to pay |
| `InvalidParams` | 115 | 115 | Amounts, dates or token not allowed |
| `WrongPayer` | 116 | 116 | Paid from another account |
| `NotAllowed` | 117 | 120 | Reserved, not returned today. A wrong signer is refused by the network |
| `Halted` | | 117 | Minting is stopped after a default |
| `NotSettled` | 118 | | The UK bank has not completed the payment |
| `BondTooSmall` | | 118 | The bond does not cover this |
| `NothingOwed` | 119 | | No pending balance to withdraw for this address and token |
| `AlreadySettled` | | 119 | The redemption is closed |
| `CapExceeded` | | 121 | Over the daily cap |
| `NoticeNotOver` | | 122 | The bond withdrawal was not announced, or its notice, or a halt, is not over |

The [Trustless Work adapter](../adapters/trustless-work/src/lib.rs) has its own list too, from 101 on.

The engine has its own list, at the top of [`contracts/engine/src/lib.rs`](../contracts/engine/src/lib.rs).

## The site

The site is static and talks to testnet directly. It plays the bank with the public test keys in
[`deploy/demo-bank`](../deploy/demo-bank). [`web/README.md`](../web/README.md) says what is real in it and what is not.
Calls that change nothing are simulated. A proof is simulated first, so a refused one is never sent.

### Public receipts

A receipt link, `#/receipt/testnet/<escrow>/<order>`, names the testnet deployment and the order, and can also carry a
settlement transaction hash. A fresh browser reads the escrow decision and proof marker from the original contract on
known deployments, listed in [`deploy/receipt-deployments.json`](../deploy/receipt-deployments.json), and checks token
delivery separately. When the original state is unavailable, the receipt keeps its Explorer references and leaves
delivery unverified.

The public receipt verifies a transfer when one matching transfer precedes one closing event for the order in the same
successful Stellar operation. Multiple closing events, ambiguous transfers, and pooled V1 debt or withdrawal events leave
delivery unverified. Stellar RPC keeps about a week of transaction history. For an older transaction the receipt reads
the archived copy from the Stellar Expert API and runs the same check on its events. It accepts the copy only if the
envelope hashes to the referenced transaction on testnet and the transaction succeeded, and it labels the result as
coming from the archive. The archive is trusted for the events it returns, as the RPC is. If neither source has the
transaction, delivery stays unverified and the receipt links the transaction on Stellar Expert.
