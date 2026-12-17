// The first thing on the site: a receipt the bank signed. Change its amount and PoW Engine, live on
// testnet, says whether the bank's signature still fits.
import { html, nothing, svg } from 'lit-html';
import { cep, sha256, signCep } from '../bank.ts';
import { ContractError, NAMES, buf, engine, fromHex, simulate } from '../chain.ts';
import { RAILS, bankKeys } from '../config.ts';
import type { Proof } from '../contracts/engine/index.ts';
import { rosette } from '../guilloche.ts';
import { refresh } from '../store.ts';
import { icon, mask, money } from '../ui.ts';
import { recorded } from './shared.ts';

const SIGNED = '1500.00';
const order = recorded.find((r) => r.rail === 0 && r.verdict?.ok)!;
const TIME = 1_797_516_500; // when the bank signed it; any fixed time will do
const make = (monto: string) => cep({ time: TIME, beneficiary: RAILS[0].seller, payer: RAILS[0].buyer, concepto: `PAGO ${order.reference}`, monto });

type Verdict = { ok: boolean; by: 'contract' | 'browser'; name?: string };
const s: { typed: string; verdict: Verdict; asking: boolean; print?: string; original?: string } =
  { typed: SIGNED, verdict: { ok: true, by: 'contract' }, asking: true };
let signature: Promise<Uint8Array<ArrayBuffer>> | undefined;
let turn = 0, timer = 0;

/** What the visitor typed, as the two-decimal amount a receipt carries. */
const amount = (typed: string) => {
  const [a = '', b = ''] = typed.replace(/[^\d.]/g, '').split('.');
  return `${a.replace(/^0+(?=\d)/, '').slice(0, 12) || '0'}.${b.slice(0, 2).padEnd(2, '0')}`;
};

async function fingerprint() {
  const at = turn, h = await sha256(make(amount(s.typed)));
  if (at !== turn) return;
  s.print = Array.from(h, (x) => x.toString(16).padStart(2, '0')).join('');
  if (amount(s.typed) === SIGNED) s.original = s.print;
  refresh();
}

async function ask() {
  const at = turn, doc = make(amount(s.typed));
  const sig = await (signature ??= bankKeys().then((k) => signCep(k.mx, make(SIGNED))));
  let verdict: Verdict;
  try {
    const { value } = await simulate<Proof>((o) => engine().verify({ key_id: fromHex(RAILS[0].keyId), signed: buf(doc), sig: buf(sig) }, o), NAMES.engine);
    verdict = { ok: !!value.issuer, by: 'contract' };
  } catch (e) {
    if (e instanceof ContractError) verdict = { ok: false, by: 'contract', name: e.contractName };
    else {
      // Testnet did not answer. This padding is deterministic, so signing again and comparing is the same test.
      const again = await signCep((await bankKeys()).mx, doc);
      const ok = again.every((x, i) => x === sig[i]);
      verdict = { ok, by: 'browser', name: ok ? undefined : 'BadSignature' };
    }
  }
  if (at !== turn) return;
  Object.assign(s, { verdict, asking: false });
  refresh();
}

function change(typed: string, wait = 350) {
  turn++;
  Object.assign(s, { typed, asking: true });
  clearTimeout(timer);
  timer = window.setTimeout(() => void ask(), wait);
  void fingerprint();
  refresh();
}

export function enterHome() {
  if (s.print) return;
  void fingerprint();
  void ask();
}

export function proof() {
  const now = amount(s.typed), edited = now !== SIGNED;
  const tone = s.asking ? 'asking' : s.verdict.ok ? 'ok' : 'bad';
  const source = s.asking ? 'Asking PoW Engine on Stellar testnet' : s.verdict.by === 'contract' ? 'PoW Engine on Stellar testnet, just now'
    : 'Testnet did not answer, so your browser checked';
  return html`
    <div class="backdrop" aria-hidden="true"><svg viewBox="0 0 200 200">${svg`<path d=${s.print ? rosette(s.print) : ''}/>`}</svg></div>
    <section class="proof" data-tone=${tone} aria-label="Try it: change what the bank signed">
      <article class="slip">
        <svg class="slip__print" viewBox="0 0 200 200" aria-hidden="true">${svg`<path d=${s.print ? rosette(s.print) : ''}/>`}</svg>
        <header><b>Receiving bank</b><span>SPEI receipt</span></header>
        <label class="slip__amount">
          <span>${edited ? 'Amount, changed by you' : 'Amount the bank signed'}</span>
          <span class="slip__edit"><input inputmode="decimal" autocomplete="off" spellcheck="false" maxlength="15" aria-label="Amount on the receipt, in pesos" .value=${s.typed}
            @focus=${(e: Event) => (e.target as HTMLInputElement).select()}
            @input=${(e: Event) => change((e.target as HTMLInputElement).value)}><i>MXN</i></span>
        </label>
        <dl><div><dt>To</dt><dd>${mask(RAILS[0].seller)}</dd></div><div><dt>From</dt><dd>${mask(RAILS[0].buyer)}</dd></div><div><dt>Reference</dt><dd>${order.reference}</dd></div></dl>
        <footer>
          <p>The pattern is drawn from the document’s fingerprint <code>${s.print ? `${s.print.slice(0, 6)}…${s.print.slice(-4)}` : ''}</code></p>
          ${s.asking ? nothing : html`<b class="pow-stamp" data-tone=${s.verdict.ok ? 'verified' : 'refused'}>${s.verdict.ok ? icon.check() : icon.x()}${s.verdict.ok ? 'Signed' : 'Not signed'}</b>`}
        </footer>
      </article>
      <div class="wire" aria-hidden="true"><i></i><span>${s.asking ? icon.clock() : s.verdict.ok ? icon.check() : icon.x()}</span><i></i></div>
      <div class="answer" role="status">
        <p class="answer__say">${s.asking ? 'Checking the signature…' : s.verdict.ok ? 'The bank signed exactly this.' : 'The bank did not sign this.'}</p>
        <p class="answer__then">${s.asking ? nothing : s.verdict.ok
          ? html`Shown in a dispute, it releases the seller’s ${money('300')} USDC to the buyer.`
          : html`<code>${s.verdict.name}</code> Shown in a dispute, it releases nothing.`}</p>
        <div class="answer__do">${edited
          ? html`<button type="button" class="pow-btn answer__btn" @click=${() => change(SIGNED, 0)}>Put back ${money(SIGNED)}</button>`
          : html`<button type="button" class="pow-btn answer__btn" @click=${() => change('15000.00', 0)}>Make it ${money('15000')}</button>`}</div>
        <p class="answer__who">${source}</p>
      </div>
    </section>`;
}

/** The fingerprint of the untouched receipt, for the "how it runs" section. */
export const signedPrint = () => s.original ?? '';
