// The design kit's components (design/README.md) as lit-html templates.
import { html, nothing, svg, type TemplateResult } from 'lit-html';
import { EXPLORER, RAILS, type Rail } from './config.ts';
import { rosette } from './guilloche.ts';
import { refresh } from './store.ts';
import { m, t } from './i18n.ts';

const line = (inner: TemplateResult) => html`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const icon = {
  check: () => line(svg`<path d="M20 6 9 17l-5-5"/>`),
  x: () => line(svg`<path d="M18 6 6 18M6 6l12 12"/>`),
  clock: () => line(svg`<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>`),
  arrow: () => line(svg`<path d="M5 12h14M12 5l7 7-7 7"/>`),
  external: () => line(svg`<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>`),
  /** The logo in one colour: "prove it with the bank's signature". */
  seal: () => line(svg`<g transform="scale(.375)" stroke-width="5.6"><path d="M4.5 20C6 35 8.5 50 14.5 50C24 50 36.5 32 36.5 18C36.5 10.5 32.5 7 28 7C23 7 19.5 11 19.5 17.5C19.5 25 23 31.5 27 37.5"/><path stroke-width="7.5" d="M30.5 40.5L39.5 53L59 11.5"/></g>`),
};

export const money = (v: string) => {
  const [a, b = '00'] = v.split('.');
  return `${a.replace(/\B(?=(\d{3})+$)/g, ',')}.${b.padEnd(2, '0').slice(0, 2)}`;
};
export const fromUnits = (v: bigint | string, decimals = 7) => {
  const s = BigInt(v).toString().padStart(decimals + 1, '0');
  return money(`${s.slice(0, -decimals)}.${s.slice(-decimals)}`);
};
export const mask = (account: string) => `••••${account.slice(-4)}`;
export const clock = (unix: number) => new Date(unix * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const countdown = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;
export const cpuText = (n?: number) => (n ? `${(n / 1e6).toFixed(1)}M` : '');

const TONES: Record<string, [string, TemplateResult | typeof nothing]> = {
  Open: ['', nothing], Taken: ['active', nothing], Claimed: ['pending', icon.clock()], Challenged: ['pending', icon.clock()],
  Released: ['verified', icon.check()], Minted: ['verified', icon.check()], Paid: ['verified', icon.check()], Verified: ['verified', icon.check()],
  Refunded: ['refused', icon.x()], Refused: ['refused', icon.x()],
  Active: ['verified', icon.check()], 'Not active yet': ['pending', icon.clock()], 'Not registered': ['refused', icon.x()],
};
export const pill = (status: string) => {
  const [tone, i] = Object.hasOwn(TONES, status) ? TONES[status] : ['', nothing];
  return html`<span class="pow-pill" data-tone=${tone}>${i}${t(status)}</span>`;
};
export const rail = (r: Rail) => html`<span class="pow-rail"><span class="pow-rail__code">${RAILS[r].code}</span><span class="pow-rail__name">${RAILS[r].name}</span></span>`;
const leg = (v: string, c: string) => html`<span><span class="pow-amount__v">${money(v)}</span><span class="pow-amount__c">${c}</span></span>`;
export const amounts = (usdc: string, fiat: string, code: string) =>
  html`<span class="pow-amount">${leg(usdc, 'USDC')}<span class="pow-amount__x" aria-label=${t('for')}>⇄</span>${leg(fiat, code)}</span>`;
export const amount = (v: string, code: string) => html`<span class="pow-amount">${leg(v, code)}</span>`;

const copied = new Set<string>();
export const hash = (value: string, label = '') => html`<span class="pow-hash" title=${value}>${label ? `${label} ` : ''}${value.slice(0, 6)}…${value.slice(-5)}
  <button type="button" aria-label=${t('Copy {what}', { what: label || 'ID' })} @click=${async () => {
    await navigator.clipboard?.writeText(value).catch(() => {});
    copied.add(value); refresh();
    setTimeout(() => { copied.delete(value); refresh(); }, 2000);
  }}>${copied.has(value) ? t('Copied') : t('Copy')}</button></span>`;

export const link = (href: string, text: string) => html`<a class="link" href=${href} target="_blank" rel="noopener">${text}${icon.external()}</a>`;
export const txLink = (h: string) => link(`${EXPLORER}/tx/${h}`, `${h.slice(0, 8)}…`);

/** Bring what just changed on screen; on a phone it is below the button that changed it. */
export const reveal = (selector: string, block: ScrollLogicalPosition = 'center') => requestAnimationFrame(() => requestAnimationFrame(() => {
  const el = document.querySelector(selector), r = el?.getBoundingClientRect();
  if (!el || !r || (r.top >= 0 && r.bottom <= innerHeight)) return;
  el.scrollIntoView({ block, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}));

type ButtonKind = 'primary' | 'secondary' | 'ghost';
export const button = (kind: ButtonKind, text: string, onClick: () => void, o: { disabled?: boolean; icon?: TemplateResult; id?: string } = {}) =>
  html`<button type="button" class=${`pow-btn pow-btn--${kind}`} id=${o.id ?? nothing} ?disabled=${o.disabled} @click=${onClick}>${o.icon}${text}</button>`;

export type Row = [label: string, value: string];
export type Stamp = { tone: 'verified' | 'refused'; text: string };
export const SYNTHETIC = m('Synthetic bank key · testnet');

/** A signed bank document. `marks`: the contract’s checks, ticked on the paper itself. Neither `fields` nor `marks`: the chain only has its hash. */
export const receipt = (o: { issuer: string; doc: string; code: string; scheme: string; fields?: Row[]; docHash?: string; stamp?: Stamp; marks?: Check[]; note?: string }) => html`
  <article class="pow-receipt" data-theme="light" style=${o.marks ? `--rows:${o.marks.length}` : nothing} aria-label=${t('Receipt')}>
    ${o.docHash ? html`<span class="receipt-print" aria-hidden="true"><svg viewBox="0 0 200 200"><path d=${rosette(o.docHash)}/></svg></span>` : nothing}
    <header class="pow-receipt__head">
      <div><div class="pow-receipt__issuer">${t(o.issuer)}</div><div class="pow-receipt__doc">${t(o.doc)}</div></div>
      ${o.stamp ? html`<b class="pow-stamp" data-tone=${o.stamp.tone}>${o.stamp.tone === 'verified' ? icon.check() : icon.x()}${o.stamp.text}</b>`
        : html`<span class="pow-rail"><span class="pow-rail__code">${o.code}</span></span>`}
    </header>
    ${o.marks ? scan(o.marks) : (o.fields ? html`<dl class="pow-receipt__rows">${o.fields.map(([k, v]) => html`<div class="pow-receipt__row"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`
      : html`<p class="body-s muted">${t('The contract holds only this fingerprint. Nobody on-chain can see the accounts or the amount.')}</p>`)}
    ${o.docHash && !o.marks ? html`<div class="receipt-hash">${hash(o.docHash, 'sha256')}</div>` : nothing}
    ${o.marks ? nothing : html`<footer class="pow-receipt__sig">
      <span>${o.scheme}</span>
      ${o.stamp || o.fields ? nothing : html`<span class="pow-pill">${t('Hash only')}</span>`}
    </footer>`}
    <p class="body-s muted synthetic">${t(o.note ?? SYNTHETIC)}</p>
  </article>`;

/** The tinted top area of a page. */
export const stage = (content: unknown) => html`<div class="stage stage--work" data-theme="dark">
  <div class="backdrop" aria-hidden="true"></div>${content}</div>`;
export const seal = (docHash: string) => html`<svg class="seal" viewBox="0 0 200 200" aria-hidden="true"><path d=${docHash ? rosette(docHash) : ''}/></svg>`;

/** The contract's checks on the receipt, read by the beam. The list ends where the contract stopped. */
export const scan = (rows: Check[]) => html`<div class="scan whole" id="checks" data-ok=${String(rows.every((r) => r.ok))}>${checks(rows)}<i class="beam" aria-hidden="true"></i></div>`;
/** Where the USDC is: in the middle while the contract holds it, then with whoever is right. */
export const track = (usdc: string, end: 'none' | 'buyer' | 'seller', rows = 0) => html`<div class="track" data-end=${end} style=${`--rows:${rows}`} role="img" aria-label=${end === 'none' ? t('The contract holds {usdc} USDC', { usdc: money(usdc) }) : end === 'buyer' ? t('The buyer has the {usdc} USDC', { usdc: money(usdc) }) : t('The seller has the {usdc} USDC', { usdc: money(usdc) })}>
  <span data-who="seller">${t('Seller')}</span><div class="rail"><b class="coin">${money(usdc).replace(/\.00$/, '')}<small>USDC</small></b></div><span data-who="buyer">${t('Buyer')}</span></div>`;

export type Check = { text: string; why: string; ok: boolean; error?: string; plain?: string };
/** Rows tick in one by one (CSS delay); the contract stops at the first failure, so do we. */
export const checks = (rows: Check[]) => html`<ul class="pow-checks">${rows.map((r, i) => html`
  <li data-ok=${String(r.ok)} style=${`--i:${i}`}>${r.ok ? icon.check() : icon.x()}
    <span>${r.text}${r.ok ? nothing : html`<small class="why-plain">${r.plain}</small>`}</span>
    <span class="pow-checks__why">${r.ok ? r.why : html`${r.error}${r.why ? html`<small>${r.why}</small>` : nothing}`}</span></li>`)}</ul>`;

export type Step = { name: string; state?: 'done' | 'now'; note?: string };
const steps = (list: Step[], cls: string) => html`<ol class=${`pow-timeline ${cls}`}>${list.map((s) => html`
  <li data-state=${s.state ?? nothing} aria-current=${s.state === 'now' ? 'step' : nothing}>${s.name}${s.note ? html`<small>${s.note}</small>` : nothing}</li>`)}</ol>`;
/** The wire. On phones the finished steps fold into "n done". */
export function timeline(list: Step[]) {
  const done = list.filter((s) => s.state === 'done').length;
  const all = done === list.length;
  const fold = all ? done - 1 : done;
  const short = fold > 1 ? [{ name: t('{n} done', { n: fold }), state: 'done' as const }, ...list.slice(fold)] : list;
  return html`${steps(list, 'wide')}${steps(short, 'narrow')}`;
}

export const progress = (titles: readonly string[], at: number, busy: boolean) => html`<ol class="progress">${titles.map((title, i) => html`
  <li data-state=${i < at ? 'done' : i === at && busy ? 'now' : 'todo'}>${i < at ? icon.check() : icon.clock()}<span>${t(title)}</span>
  <span class="mono-s muted">${i < at ? t('Done') : i === at && busy ? t('Working') : t('Waiting')}</span></li>`)}</ol>`;

export const notice = (tone: 'pending' | 'refused' | '', text: string | TemplateResult) =>
  html`<p class="notice body-s" data-tone=${tone} role=${tone === 'refused' ? 'alert' : 'status'}>${text}</p>`;
