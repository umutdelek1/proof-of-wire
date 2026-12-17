// The middle of the first page: one order, four receipts a buyer might show, and where the USDC goes.
// Every receipt is really signed here by the demo bank. The facts are compared with the order in the
// contract's own order; the signature is put to PoW Engine on testnet.
import { html, nothing, svg } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { cep, sha256, signCep } from '../bank.ts';
import { ContractError, NAMES, buf, engine, fromHex, hex, simulate } from '../chain.ts';
import { ERROR_TEXT, RAILS, bankKeys } from '../config.ts';
import type { Proof } from '../contracts/engine/index.ts';
import { rosette } from '../guilloche.ts';
import { refresh } from '../store.ts';
import { icon, mask, money } from '../ui.ts';
import { recorded } from './shared.ts';

const R = RAILS[0], AGREED = '1500.00';
const order = recorded.find((r) => r.rail === 0 && r.verdict?.ok)!;
const TIME = 1_797_516_500; // when the bank signed it; any fixed time will do
type Show = { tab: string; from: string; signed: string; shown: string };
const CASES = {
  real: { tab: 'Real receipt', from: R.buyer, signed: AGREED, shown: AGREED },
  half: { tab: 'Paid half', from: R.buyer, signed: '750.00', shown: '750.00' },
  third: { tab: 'Someone else paid', from: R.third, signed: AGREED, shown: AGREED },
  edited: { tab: 'Edited receipt', from: R.buyer, signed: '150.00', shown: AGREED },
} satisfies Record<string, Show>;
type Case = keyof typeof CASES;

/** `at`: the row the contract stops at; rows.length when it pays. */
type Result = { print: string; at: number; error?: string; by: 'contract' | 'browser' | 'facts' };
const s: { pick: Case; turn: number; done: Partial<Record<Case, Result>> } = { pick: 'real', turn: 0, done: {} };

const make = (c: Show, monto: string) => cep({ time: TIME, beneficiary: R.seller, payer: c.from, concepto: `PAGO ${order.reference}`, monto });
const rows = (c: Show): [string, string][] => [
  ['Paid to the seller', mask(R.seller)], ['Paid from the buyer', mask(c.from)], ['Exact amount', `${money(c.shown)} ${R.fiat}`],
  ['Names only this order', order.reference], ['Signed by the bank', R.scheme]];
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
export function enterHome() { if (!s.turn) void show('real'); }

const BY = { contract: 'Signature checked by the contract on testnet', browser: 'Testnet is not answering; signature checked in your browser', facts: 'Compared with the order, the way the contract does' };

export function proof() {
  const c = CASES[s.pick], r = s.done[s.pick], list = rows(c), paid = r?.at === ALL;
  const end = r ? (paid ? 'buyer' : 'seller') : 'none';
  return html`
    <section class="panel try" data-theme="dark" data-end=${end} aria-label="Try it: which receipt does the buyer show?">
      <div class="tabs" role="group" aria-label="The buyer shows">${(Object.keys(CASES) as Case[]).map((k) => html`
        <button type="button" aria-pressed=${String(k === s.pick)} @click=${() => void show(k)}>${CASES[k].tab}</button>`)}</div>
      ${keyed(`${s.pick}${r ? 1 : 0}`, html`<div class="try__run" style=${`--end:${r ? Math.min(r.at + 1, ALL) : 0}`}>
        <div class="node"><span>Seller locked</span><b>300.00 <i>USDC</i></b></div>
        <svg class="in" viewBox="0 0 80 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 5H80"/></svg>
        <article class="paper" data-theme="light">
          <svg class="paper__print" viewBox="0 0 200 200" aria-hidden="true">${svg`<path d=${r ? rosette(r.print) : ''}/>`}</svg>
          <header><div><b>Receiving bank</b><span>SPEI receipt</span></div>
            ${r ? html`<b class="pow-stamp" data-tone=${paid ? 'verified' : 'refused'}>${paid ? icon.check() : icon.x()}${paid ? 'Verified' : 'Refused'}</b>` : nothing}</header>
          <ul>${list.map(([text, value], i) => html`<li data-ok=${!r || i > r.at ? nothing : String(i < r.at)} style=${`--i:${i}`}>
            <span class="tick__icon">${!r || i > r.at ? nothing : i < r.at ? icon.check() : icon.x()}</span><span>${text}</span><code>${value}</code></li>`)}</ul>
          <footer><code title="Fingerprint of the document">${r ? `sha256 ${r.print.slice(0, 6)}…${r.print.slice(-4)}` : ''}</code></footer>
        </article>
        <svg class="out" viewBox="0 0 96 200" preserveAspectRatio="none" aria-hidden="true"><path class="to-buyer" d="M0 100H28Q48 100 48 80V60Q48 40 68 40H96"/><path class="to-seller" d="M0 100H28Q48 100 48 120V140Q48 160 68 160H96"/></svg>
        <div class="ends">
          <div class="node" data-who="buyer"><span>Buyer</span><b>${paid ? '300.00' : '0.00'} <i>USDC</i></b></div>
          <div class="node" data-who="seller"><span>Seller</span><b>${r && !paid ? '300.00' : '0.00'} <i>USDC</i></b></div>
        </div>
      </div>
      <div class="answer" role="status"><p>${!r ? 'Checking the receipt…' : paid ? 'The bank signed it. The buyer is paid.' : html`<code>${r.error}</code> ${ERROR_TEXT[r.error ?? '']}. The seller gets the USDC back.`}</p>
        <span>${r ? BY[r.by] : ''}</span></div>`)}
    </section>`;
}
