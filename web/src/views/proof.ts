// The middle of the first page: one order, four receipts a buyer might show, and where the USDC goes.
// Every receipt is really signed here by the demo bank. The facts are compared with the order in the
// contract's own order; the signature is put to PoW Engine on testnet.
import { html, nothing, svg } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { cep, sha256, signCep } from '../bank.ts';
import { ContractError, NAMES, buf, engine, fromHex, hex, simulate } from '../chain.ts';
import { RAILS, bankKeys } from '../config.ts';
import type { Proof } from '../contracts/engine/index.ts';
import { rosette } from '../guilloche.ts';
import { pilot } from '../pilot.ts';
import { refresh } from '../store.ts';
import { icon, mask, money, reveal } from '../ui.ts';
import { recorded } from './shared.ts';
import { m, t } from '../i18n.ts';

const R = RAILS[0], AGREED = '1500.00';
const order = recorded.find((r) => r.rail === 0 && r.verdict?.ok)!;
const TIME = 1_797_516_500; // when the bank signed it; any fixed time will do
type Show = { tab: string; from: string; signed: string; shown: string };
const CASES = {
  real: { tab: m('Real receipt'), from: R.buyer, signed: AGREED, shown: AGREED },
  half: { tab: m('Paid half'), from: R.buyer, signed: '750.00', shown: '750.00' },
  third: { tab: m('Someone else paid'), from: R.third, signed: AGREED, shown: AGREED },
  edited: { tab: m('Edited receipt'), from: R.buyer, signed: '150.00', shown: AGREED },
} satisfies Record<string, Show>;
type Case = keyof typeof CASES;

/** `at`: the row the contract stops at; rows.length when it pays. */
type Result = { print: string; at: number; error?: string; by: 'contract' | 'browser' | 'facts' };
const s: { pick: Case; turn: number; done: Partial<Record<Case, Result>> } = { pick: 'real', turn: 0, done: {} };

const make = (c: Show, monto: string) => cep({ time: TIME, beneficiary: R.seller, payer: c.from, concepto: `PAGO ${order.reference}`, monto });
const rows = (c: Show): [string, string][] => [
  [t('Paid to the seller'), mask(R.seller)], [t('Paid from the buyer'), mask(c.from)], [t('Exact amount'), `${money(c.shown)} ${R.fiat}`],
  [t('Names this order'), order.reference], [t('Signed by the bank'), R.scheme]];
const PAYER = 1, AMOUNT = 2, SIGNATURE = 4, ALL = 5;

async function check(c: Show): Promise<Result> {
  const doc = make(c, c.shown), print = hex(await sha256(doc));
  if (c.from !== R.buyer) return { print, at: PAYER, error: 'WrongPayer', by: 'facts' };
  if (c.shown !== AGREED) return { print, at: AMOUNT, error: 'WrongAmount', by: 'facts' };
  const keys = await bankKeys(), sig = await signCep(keys.mx, make(c, c.signed));
  try {
    const { value } = await simulate<Proof>((o) => engine().verify({ key_id: fromHex(R.keyId), signed: buf(doc), sig: buf(sig) }, o), NAMES.engine);
    return { print, at: value.issuer ? ALL : SIGNATURE, by: 'contract' };
  } catch (e) {
    if (e instanceof ContractError) return { print, at: SIGNATURE, error: e.contractName, by: 'contract' };
    // Testnet did not answer. This padding is deterministic, so signing again and comparing is the same test.
    const again = await signCep(keys.mx, doc);
    return again.every((x, i) => x === sig[i]) ? { print, at: ALL, by: 'browser' } : { print, at: SIGNATURE, error: 'BadSignature', by: 'browser' };
  }
}

async function show(pick: Case) {
  const turn = ++s.turn;
  s.pick = pick;
  refresh();
  if (s.done[pick] && s.done[pick].by !== 'browser') return;
  const r = await check(CASES[pick]);
  s.done[pick] = r;
  if (turn === s.turn) refresh();
}
/** Until someone touches it, the page shows the four receipts by itself, one after the other. */
let auto = !matchMedia('(prefers-reduced-motion: reduce)').matches, timer = 0;
const PLAY = 7000;
function next() {
  clearTimeout(timer);
  if (!auto) return;
  timer = window.setTimeout(() => {
    const keys = Object.keys(CASES) as Case[], here = !location.hash.replace(/^#\/?/, '') && !document.hidden && !pilot.on;
    if (here) void show(keys[(keys.indexOf(s.pick) + 1) % keys.length]).then(next); else next();
  }, PLAY);
}
const choose = (k: Case) => { auto = false; clearTimeout(timer); void show(k); reveal('.answer', 'end'); };
export function enterHome() { if (!s.turn) void show('real').then(next); }

const BY = { contract: m('Signature checked by the contract on testnet'), browser: m('Testnet is not answering; signature checked in your browser'), facts: m('Compared with the order, the way the contract does') };

const TEXT: Record<Case, string> = {
  real: m('The bank signed it. The buyer gets the USDC.'),
  half: m('The bank signed 750.00, not 1,500.00. The seller keeps the USDC.'),
  third: m('The money came from a stranger’s account. The seller keeps the USDC.'),
  edited: m('The bank never signed this version. The seller keeps the USDC.'),
};

/** The choice of receipts, beside the headline on wide screens. */
export const tabs = () => html`<div class="tabs" role="group" aria-label=${t('The buyer shows')}>${(Object.keys(CASES) as Case[]).map((k) => html`
  <button type="button" aria-pressed=${String(k === s.pick)} data-auto=${String(auto)} @click=${() => choose(k)}>${t(CASES[k].tab)}</button>`)}</div>`;

export function proof() {
  const c = CASES[s.pick], r = s.done[s.pick], list = rows(c), paid = r?.at === ALL;
  const end = r ? (paid ? 'buyer' : 'seller') : 'none';
  return html`
    <section class="try" data-end=${end} aria-label=${t('Which receipt does the buyer show?')}>
      ${keyed(`${s.pick}${r ? 1 : 0}`, html`<div class="scene" style=${`--rows:${r ? Math.min(r.at + 1, ALL) : 0}`}>
        <svg class="scene__print" viewBox="0 0 200 200" aria-hidden="true">${svg`<path d=${r ? rosette(r.print) : ''}/>`}</svg>
        <article class="paper" data-theme="light">
          <header><div><b>${t('Receiving bank')}</b><span>${t('SPEI receipt')}</span></div>
            ${r ? html`<b class="pow-stamp" data-tone=${paid ? 'verified' : 'refused'}>${paid ? icon.check() : icon.x()}${t(paid ? 'Verified' : 'Refused')}</b>` : nothing}</header>
          <div class="scan"><ul>${list.map(([text, value], i) => html`<li data-ok=${!r || i > r.at ? nothing : String(i < r.at)} style=${`--i:${i}`}>
            <span class="tick__icon">${!r || i > r.at ? nothing : i < r.at ? icon.check() : icon.x()}</span><span>${text}</span><code>${value}</code></li>`)}</ul>
            ${r ? html`<i class="beam" aria-hidden="true"></i>` : nothing}</div>
          <footer><code title=${t('Fingerprint of the document')}>${r ? `sha256 ${r.print.slice(0, 6)}…${r.print.slice(-4)}` : ''}</code></footer>
        </article>
        <div class="track">
          <span data-who="seller">${t('Seller')}</span>
          <div class="rail"><b class="coin">300<small>USDC</small></b></div>
          <span data-who="buyer">${t('Buyer')}</span>
        </div>
      </div>
      <div class="answer" role="status" style=${`--rows:${r ? Math.min(r.at + 1, ALL) : 0}`}><p>${r ? t(TEXT[s.pick]) : t('Checking the receipt…')}</p>
        <span>${r ? html`${r.error ? html`<code>${r.error}</code> ` : nothing}${t(BY[r.by])}` : ''}</span></div>`)}
    </section>`;
}
