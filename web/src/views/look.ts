// Any order, read from the contracts by its number: what somebody sees who opens a shared link.
// Nothing here comes from the browser that made the order.
import { html } from 'lit-html';
import { ContractError } from '../chain.ts';
import { EXPLORER, KNOWN_USDC, RAILS, deployment } from '../config.ts';
import { lookUp, rules, type Looked } from '../orders.ts';
import { createOrderCache, issuerTrustWarning } from '../safety.ts';
import { refresh } from '../store.ts';
import { amounts, clock, icon, link, notice, pill, rail, receipt, stage, timeline, track, type Step } from '../ui.ts';
import { t } from '../i18n.ts';

const ended = (o: Looked) => o.chain.status === 'Released' || o.chain.status === 'Refunded';
const seen = createOrderCache<Looked>(ended);

export async function look(id: string | undefined) {
  await seen.load(id, lookUp, (e) => e instanceof ContractError && e.contractName === 'NotFound', refresh);
}

const head = (title: string, text: string) => stage(html`<div><a class="open" href="#/">${t('All orders')}</a><h1 class="display-l" tabindex="-1">${title}</h1></div><p>${text}</p>`);
const account = (who: string, a?: string) => html`<div><dt>${who}</dt><dd>${a ? link(`${EXPLORER}/account/${a}`, `${a.slice(0, 4)}…${a.slice(-4)}`) : t('Nobody yet')}</dd></div>`;

function story(o: Looked): [title: string, text: string] {
  const c = o.chain;
  if (c.status === 'Released') return o.proven ? [t('Released to the buyer, proven'), t('The contract checked the bank’s signature on the receipt and paid the buyer.')]
    : o.proven === undefined ? [t('Released to the buyer'), t('This deployment does not report whether the bank verified this order.')]
    : [t('Released to the buyer'), t('Nobody had to prove anything. The bank document never went on-chain.')];
  if (c.status === 'Refunded') return [t('Refunded to the seller'), c.claim_hash ? t('The buyer showed no valid receipt in time.') : t('The buyer never claimed the USDC.')];
  if (c.status === 'Challenged') return [t('In dispute'), t('The buyer must show the bank’s receipt by {time}.', { time: clock(c.reveal_by) })];
  if (c.status === 'Claimed') return [t('The buyer says they paid'), t('The seller can still challenge.')];
  return [t('In progress'), t('The contract holds the USDC.')];
}

export function lookedOrder(id: string | undefined) {
  const o = seen.get(id), title = t('Order {id}', { id: id ?? '' });
  if (!o || o === 'reading') return head(title, t('Reading the contract…'));
  if (o === 'missing') return head(t('Order not found'), t('The contract has no order with this number.'));
  if (o === 'unavailable') return head(title, t('Testnet is not answering right now.'));
  const R = RAILS[o.rail], c = o.chain, [what, text] = story(o), over = ended(o), warn = issuerTrustWarning(o.token, KNOWN_USDC);
  // The chain cannot see the bank payment, so it is not a step here.
  const names = ['Open', ...(c.taken_at ? ['Taken'] : []), ...(c.claimed_at ? ['Claimed'] : []), ...(c.challenged ? ['Challenged'] : []), ...(o.proven ? ['Proven'] : []), ...(over ? [c.status] : [])];
  const steps: Step[] = names.map((name) => ({ name: t(name), state: 'done' }));
  if (!over) steps.push({ name: t('Released'), state: 'now' });
  // The order's proof marker records that all these checks passed.
  const marks = o.proven ? rules(o.rail, { to: '', from: '', amount: o.fiat, reference: o.reference, hash: c.claim_hash ?? '' }, { secret: true }).map((r) => ({ ...r, ok: true })) : undefined;
  return stage(html`
    <div class="row between"><div><a class="open" href="#/">${t('All orders')}</a><div class="row"><h1 class="display-l" tabindex="-1">${title}</h1>${pill(c.status)}</div></div>
      <div class="deal">${amounts(o.usdc, o.fiat, R.fiat)}${rail(o.rail)}</div></div>
    <div class="panel" data-theme="dark">${timeline(steps)}
    <div class="bench">
      <div class="col">
        <section class="act" aria-live="polite"><h2 class="act__title">${what}</h2><p>${text}</p>${warn ? notice('pending', t(warn)) : ''}</section>
        ${track(o.usdc, c.status === 'Released' ? 'buyer' : c.status === 'Refunded' ? 'seller' : 'none', marks?.length ?? 0)}
        <section class="rules"><dl>${account(t('Seller'), o.seller)}${account(t('Buyer'), o.buyer)}
          <div><dt>${t('Payment reference')}</dt><dd>${o.reference}</dd></div></dl>
          <p class="body-s muted">${t('Read from the contract just now, not from this site.')} ${link(`${EXPLORER}/contract/${deployment.contracts.escrow}`, t('Contract on Stellar Expert'))}</p></section>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">${t('Open your own order')}</a></div>
      </div>
      ${c.claim_hash ? receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, docHash: c.claim_hash, marks, stamp: o.proven ? { tone: 'verified', text: t('Verified') } : undefined })
        : html`<p class="blank">${t('The buyer has not claimed yet')}</p>`}
    </div></div>`);
}

/** The link to an order, sent with the phone's share sheet or copied. */
let sent = '';
export async function share(id: string) {
  const url = `${location.origin}${location.pathname}#/order/${id}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void await navigator.share({ title: `Proof of Wire, ${t('Order {id}', { id })}`, url });
    await navigator.clipboard.writeText(url);
    sent = id; refresh();
    setTimeout(() => { sent = ''; refresh(); }, 2500);
  } catch { /* closed the share sheet, or no clipboard: the address bar has the same link */ }
}
export const shareLink = (id: string) => html`<button type="button" class="open plain" @click=${() => void share(id)}>${sent === id ? icon.check() : icon.external()}${sent === id ? t('Link copied') : t('Share this order')}</button>`;
