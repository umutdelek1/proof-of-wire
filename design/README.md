# Proof of Wire: brand and UI kit

Load `fonts.css` (Google Fonts; `web/` bundles the same fonts itself), `tokens.css`, then `components.css`. Set `data-theme="light"` (Paper) or `data-theme="dark"` (Ink) on `<html>`. Wrap app content in `class="pow"`. Logos are in `logos/`, and `tokens.json` is the machine-readable source.

Proof of Wire turns a bank's own signature into something a Stellar contract can check. Everything we design shows that one idea: **a signed paper receipt, a wire, a verdict.** It is a financial tool, so it should look calm, exact and legible, never "crypto".

## The idea in four images
- **The receipt.** A signed bank document is the hero of every screen, slide and video. Draw it with the `Receipt` component: a `surface-200` paper slip, `mono` field values and a torn bottom edge.
- **The fingerprint.** A rosette like the ones on banknotes, drawn from the document's SHA-256 (`web/src/guilloche.ts`). The same document always draws the same rosette; change one digit and it is another one. Never use it as decoration without a document.
- **The wire.** Money and proofs travel along one line. `accent` yellow, shared with Stellar, marks the one primary action and the wire on black. Never a background wash.
- **The verdict.** Every proof ends in a word: *Verified* (`verified`) or the failed check (`refused`). A verdict always comes as a word plus an icon, never as colour alone.

## Content fundamentals
- **Voice:** precise, plain, confident. We state facts the contract checked. Write "Verified by the bank's signature", not "trustless magic". Write "Released 2 h after claim; nobody challenged", not "Success!".
- **Person:** address the user as *you*. The product is *Proof of Wire* (never "PoW" alone in user copy). Parts are *PoW Engine*, *PoW Escrow* and *PoW Mint* in docs and slides.
- **Casing:** sentence case for headings, buttons and labels. No uppercase labels. The one exception is the stamp, because rubber stamps look that way.
- **Money:** write the amount, two decimals, a space and the ISO code: `1,500.00 MXN`, `250.00 GBP`, `300.00 USDC`. Put the token leg first and the fiat leg second.
- **Names of things:** use the contract's own words: order states (*Open, Taken, Claimed, Challenged, Released, Refunded*), error names (`WrongPayer`, `NotSettled`), rails (`MX · SPEI`, `UK · Faster Payments`).
- **No emoji, no exclamation marks, no hype words** ("revolutionary", "seamless", "magic").
- **Privacy in copy:** never show a real name, tax ID or full account number. Mask accounts to the last four digits (`••••3344`). Demo data is synthetic and says so ("Synthetic bank key, testnet").

## Colour
Two themes from one token set: **Paper** (`light`, the default for the app and documents) and **Ink** (`dark`, for slides, video and hero sections).

- **Grounds:**
  - Page: `surface-100`. White in Paper, ink-black in Ink.
  - Top area of every page: `surface-300`. On it lies one black panel (`#17181a`, `data-theme="dark"`) where the money and the document meet; the white receipt inside it keeps `data-theme="light"`.
  - Cards and receipts: `surface-200`.
  - Field rows, hash wells and stripes: `surface-300`.
- **Text:**
  - Body text is `ink` and secondary text is `ink-muted`, on any surface.
  - Links and emphasized figures are `accent-text`.
- **Brand:** `accent` yellow fills the primary button, and draws the wire and the logo's tick on black. Thin strokes on light use `accent-line`; the logo on light is ink, with a darker yellow tick. Keep yellow to at most about 10% of a screen.
- **Verdicts:**
  - `verified` on `verified-soft`: released, minted, check passed.
  - `pending` on `pending-soft`: claimed, challenged, countdowns.
  - `refused` on `refused-soft`: refused proof, refunded, defaulted.
  - These three are never decoration.
- **Lines:**
  - `line` is for decorative 1px dividers.
  - `line-strong` is for control borders (inputs, secondary buttons, rail badges) at 3:1.
- **Do not** use gradients (other than the receipt's torn edge), purple or blue accents, neon glows, or colour on photos.

## Typography
- **Families:**
  - `display`: IBM Plex Sans 600. Headlines, kept small: the site is a tool, not a poster. The wordmark alone keeps Space Grotesk 600 (`--font-logo`).
  - `sans`: IBM Plex Sans 400/500/600. Interface and running text.
  - `mono`: IBM Plex Mono 400/500. Money, receipt fields, hashes, timestamps.
  - They load through `fonts.css`.
- **Display styles:** set hero lines in `display-xl` (one per screen), section and slide headlines in `display-l`, page and panel headings in `heading`, and card titles in `title`.
- **Text and data styles:**
  - Running text is `body`, secondary text is `body-s`, and field labels and pills are `label`.
  - Money is `amount`. Receipt values and references are `mono`. Hashes and IDs are `mono-s`, truncated in the middle.
- Figures are always mono, so amounts line up. Never set money in the display face.

## Layout, spacing, shape
- **Grid:** a 4px grid. Spacing tokens: `space-1` 4, `space-2` 8, `space-3` 12, `space-4` 16, `space-6` 24, `space-8` 32, `space-12` 48.
- **Padding and gaps:**
  - Cards pad `space-6` (`space-4` on phones).
  - Panels sit `space-8` apart.
  - Page sections sit `space-12` apart.
- **App layout:** max content width 1120px. The desktop app uses two columns: the order or deposit on the left, its receipt and checks on the right. On phones, one column with the receipt below.
- **Radii:**
  - `radius-sm`: hash chips and field rows.
  - `radius-md`: buttons and inputs.
  - `radius-lg`: cards and the receipt.
  - `radius-pill`: pills and rail badges.
- **Elevation:** only cards and receipts cast `shadow-card`. Everything else is flat, separated by surface tone.

## Iconography
- Use 24px-grid line icons, 2px stroke, round caps and joins, drawn in `currentColor`, shown at 14–18px.
- Use Lucide (pin `lucide@0.460.0` from jsDelivr if a package is needed) or inline SVG in that style.
- Core set: check (verified), x (refused), clock (pending), arrow-right (navigation), copy, external-link, and the **seal** (a short wire entering a ring with a check), which means "prove with the bank's signature".
- No emoji, no flags (use two-letter codes `MX` and `UK` in the `RailBadge`), and no 3D or illustrated icons.

## Logo
- **What it is:** a W for Wire, in two strokes. The thin one is handwriting: the bank's signature. The bold yellow one is a tick: Stellar's check. They are the two halves of the tagline, and the tick always lies over the signature.
- **Files:** use `pow-mark.svg` on Paper, `pow-mark-on-dark.svg` on Ink, and `pow-app-icon.svg` for favicons, avatars and the video end card (see `logos/`).
- **Lockup:** the mark plus the wordmark "Proof of Wire" in `display` 600, `ink`, gap `space-2`.
- **Spacing:** clear space equals half the mark's height on every side. Minimum size 20px, or 16px as the app icon.
- **Motion:** it may write itself once, when a page opens: the signature in 1 s, then the tick in 0.35 s. Never in a loop.
- Never recolour, outline, rotate or shadow the mark, and never show one stroke without the other.

## Motion
- Motion means *a proof travelling*. Allow it only on these moments:
  - **The wire pulse:** `.pow-wire-pulse`, a 600 ms accent ring when a check passes or a step completes.
  - **Ticking:** checklist rows ticking in one by one at 120 ms intervals after a proof returns.
  - **Countdown chips** updating each second.
- Ease out, no bounces, no parallax, no confetti.
- Respect `prefers-reduced-motion`: show the final state at once.

## Focus and accessibility
- **Focus ring:** 2px solid `focus` with a 2px offset on every interactive element. It is at least 6.8:1 on `surface-200` in both themes.
- **Contrast:** every text pair named above meets WCAG AA in both themes. The lowest pair is `verified` on `surface-300` (Paper) at 5.2:1.
- **Status:** status is never colour-only. Pills, stamps and checklist rows always carry a word and an icon.

## Surfaces
- **Web app (demo):** Paper theme. Wallet connect (Stellar Wallets Kit / Freighter) top right as a secondary button. Each screen has one primary action. Order cards show `RailBadge`, `AmountPair`, `StatusPill` and `EscrowTimeline`. The dispute view shows the `Receipt` beside the `CheckList`.
- **Slides:** Ink theme.
  - One claim per slide in `display-l`, with a receipt or checklist as the visual.
  - Numbers set in `amount` with their source in `body-s`/`ink-muted`.
  - Margins are `space-12` scaled to the slide (about 64px at 1920).
  - Title slide: the app icon, "Proof of Wire" in `display-xl`, and the tagline.
- **Video:** Ink theme with 1920×1080 frames. Captions in `body` at 2× size. Receipts slide in along the wire. The end card is the app icon, the wordmark and the repo URL in `mono`.
- **README and docs:** GitHub renders plain Markdown, so use the tagline, tables and the mermaid flow. Do not paste colour swatches or screenshots of tokens.

## Tagline
**The bank already signed it. Stellar checks it.** Use it verbatim on the title slide, the app header empty state, the video end card and the repo description.

## Components

### Button

Buttons trigger one escrow or mint action each; the label is the action's verb.

**Markup:** `<button class="pow-btn pow-btn--primary|--secondary|--ghost">`, optional leading 18px icon (inline SVG, `currentColor`).

- **Primary** (`accent` fill, `on-accent` text): the one action that moves money forward on the screen: *Take order*, *Claim*, *Prove payment*, *Mint*. One per view.
- **Secondary** (`surface-200`, `line-strong` border): the counter-move: *Challenge*, *Cancel*, *Redeem*.
- **Ghost** (`accent-text`): navigation and inspection: *View receipt →*, *Copy ID*.
- Disabled shows *why* next to it ("Window closes in 41 min"), never a bare greyed button.
- Focus: 2px `focus` outline, 2px offset. Labels in sentence case, no ending punctuation, no emoji.

### StatusPill

A status pill names the state of an escrow order, a mint deposit or a redemption in one uppercase word.

**Markup:** `<span class="pow-pill" data-tone="…">` with `data-tone` = none (neutral), `active`, `pending`, `verified`, `refused`.

| State (contract) | Tone | Icon |
|---|---|---|
| Open | neutral | none |
| Taken | active | none |
| Claimed, Challenged | pending | clock |
| Released, Minted, Paid | verified | check |
| Refunded, Defaulted, Refused | refused | cross |

- The word carries the meaning: never a coloured dot alone (verified and refused are told apart by word + icon, not hue).
- Use the contract's own state names, so the UI, the README and the tests say the same thing.

### RailBadge

A rail badge says which bank rail and which signed document settle an order.

**Markup:** `<span class="pow-rail"><span class="pow-rail__code">MX</span><span class="pow-rail__name">SPEI · Banxico CEP</span></span>`.

- Values: `MX` · *SPEI · Banxico CEP* (contract `RAIL_SPEI`), `UK` · *Faster Payments · Open Banking* (`RAIL_FPS`).
- Show it on every order card and in the order header. Country code first, always two letters, never a flag emoji.

### HashChip

A hash chip shows a long identifier in `mono-s`, cut in the middle (first 6 … last 5), with an optional Copy action.

**Markup:** `<span class="pow-hash">CBQ3UW…P7KXA <button>Copy</button></span>`.

- Use for contract IDs, transaction hashes, receipt hashes (`sha256 …`), engine key IDs with their issuer label.
- Copy puts the FULL value on the clipboard and the button reads *Copied* for 2 s.
- Link transaction and contract IDs to Stellar Expert (testnet) with a ghost link beside the chip, not inside it.

### AmountPair

An amount pair shows both legs of a trade: the Stellar token and the bank-side fiat.

**Markup:** `.pow-amount` > value (`.pow-amount__v`, `amount` style) + currency code (`.pow-amount__c`), `.pow-amount__x` (⇄) between legs.

- Always two decimals and an ISO currency code after the number (`1,500.00 MXN`, `250.00 GBP`, `300.00 USDC`). Never a currency symbol alone.
- Token leg on the left, fiat leg on the right, on every screen.
- Tabular numerals (`IBM Plex Mono`) so columns of amounts line up.

### Receipt

The receipt card renders a bank- or government-signed document as a paper slip: issuer, document type, the fields the contract binds, the signature scheme, and the verdict stamp.

**Markup:** `article.pow-receipt` > `header.pow-receipt__head` (issuer in `title`, document type in `label`, rail code) > `dl.pow-receipt__rows` (one `.pow-receipt__row` per bound field: `dt` label, `dd` mono value) > `footer.pow-receipt__sig` (scheme + key chip, `.pow-stamp`).

- Show only the fields the contract checks, in the contract's order: To, From, Amount, Reference, Time (MX); Status, Amount, From, To, Reference, Time (UK). Mask account numbers to the last four digits (`••••3344`); never show names or tax IDs, even though the real document holds them.
- The stamp is the verdict of the PoW Engine and the app: `Verified` (verified) or the failed check in two words (`Not settled`, `Wrong payer`, `Forged`), refused tone.
- The torn bottom edge is the brand's signature shape: keep it; don't add other decoration. It is cut in the ground colour: on any ground other than `surface-100`, set `--pow-ground` on the card (e.g. `style="--pow-ground: var(--surface-200)"`).
- Before a dispute, the chain holds only the receipt's hash: show the card with the stamp `Hash only` (neutral pill) and the hash chip, not the fields.

### CheckList

The checklist shows each rule the contract applied to a revealed document, in order, with the value it compared.

**Markup:** `ul.pow-checks` > `li[data-ok="true|false"]` = icon (check / cross) + rule in plain words + `.pow-checks__why` (the compared value, or the contract's error name on failure).

- Rules, in contract order: signature (scheme), payee, payer, amount, reference, time window, one-use (engine). UK adds *Settled* first.
- Stop the list at the first failure, exactly like the contract does, and show the error name as the contract returns it (`WrongPayer`, `NotSettled`, `BadSignature`).
- Word the rules as facts ("Paid to the seller"), never as questions or jargon ("payee_commit match").

### EscrowTimeline

The escrow timeline draws an order's life as a wire: done steps are filled in `accent-line`, the current step is an open ring, future steps are grey.

**Markup:** `ol.pow-timeline` > `li[data-state="done|now"]` (no attribute = future) with the step name and an optional `<small>` time or deadline in mono.

- Steps: Open → Taken → Paid → Claimed → (Challenged → Proven) → Released | Refunded. Show *Challenged* only if it happened.
- The `now` step always carries its deadline ("reveal by 12:45", "window ends 13:35").
- Six steps fit a 360px phone; past seven, collapse the finished ones into "4 done".

### Wordmark

The wordmark lockup is the mark plus "Proof of Wire" set live in `display` 600; use it in the app header, the deck title slide and the video end card.

**Markup:** `<span class="pow-wordmark"><img src="pow-mark.svg" alt="">Proof of Wire</span>` (36px mark at 24px type; scale both together).

- Paper theme: `pow-mark.svg`; Ink theme: `pow-mark-on-dark.svg` (see Logos). The text is `ink` and follows the theme.
- App icon (`pow-app-icon.svg`) stands alone: favicon, wallet dialogs, avatar. Never place the wordmark next to the app icon.
- Clear space: half the mark's height on all sides. Never set the name in another face, never all caps, never "PoW" in place of the full name in user-facing copy.
