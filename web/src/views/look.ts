// Any order, read from the contracts by its number: what somebody sees who opens a shared link.
// Nothing here comes from the browser that made the order.
import { html, nothing } from 'lit-html';
import { until } from 'lit-html/directives/until.js';
import { ContractError, server, units } from '../chain.ts';
import { EXPLORER, EXPLORER_API, KNOWN_USDC, PASSPHRASE, RAILS, deployment, priorReceiptDeployment } from '../config.ts';
import { archivedEvents, delivered, isTransactionHash } from '../delivery.ts';
import { lookUp, rules, type Looked } from '../orders.ts';
import { createOrderCache, issuerTrustWarning, parseReceiptPath } from '../safety.ts';
import { refresh } from '../store.ts';
import { amounts, clock, icon, link, notice, pill, rail, receipt, stage, timeline, track, type Step } from '../ui.ts';
import { t } from '../i18n.ts';
import { recorded } from './shared.ts';

const ended = (o: Looked) => o.chain.status === 'Released' || o.chain.status === 'Refunded';
const receipts = new Map<string, ReturnType<typeof createOrderCache<Looked>>>();
function ordersFor(escrow: string) {
  let cache = receipts.get(escrow);
  if (!cache) {
    cache = createOrderCache<Looked>(ended);
    receipts.set(escrow, cache);
  }
  return cache;
}

export async function look(id: string | undefined, escrow = deployment.contracts.escrow) {
  await ordersFor(escrow).load(id, (id) => lookUp(id, escrow), (e) => e instanceof ContractError && e.contractName === 'NotFound', refresh);
}

export const publicReceiptHref = (id: string, escrow = deployment.contracts.escrow, tx?: string) =>
  `#/receipt/${deployment.network}/${escrow}/${id}${isTransactionHash(tx) ? `?tx=${tx}` : ''}`;

export function lookReceipt(hash: string) {
  const scope = parseReceiptPath(hash);
  if (scope && (scope.escrow === deployment.contracts.escrow || priorReceiptDeployment(scope.escrow))) {
    return look(scope.id, scope.escrow);
  }
}

const head = (title: string, text: string, tx?: string, escrow?: string) => stage(html`<div><a class="open" href="#/">${t('All orders')}</a><h1 class="display-l" tabindex="-1">${title}</h1></div><p>${text}</p><div class="row">${escrow ? link(`${EXPLORER}/contract/${escrow}`, t('Original escrow on Stellar Expert')) : nothing} ${inspectReference(tx)}</div>`);
const account = (who: string, a?: string) => html`<div><dt>${who}</dt><dd>${a ? link(`${EXPLORER}/account/${a}`, `${a.slice(0, 4)}…${a.slice(-4)}`) : t('Nobody yet')}</dd></div>`;

function story(o: Looked): [title: string, text: string] {
  const c = o.chain;
  if (c.status === 'Released') return o.proven ? [t('Released to the buyer, proven'), t('The contract accepted the signed receipt and awarded the order to the buyer.')]
    : o.proven === undefined ? [t('Released to the buyer'), t('Proof status is unavailable for this order.')]
    : [t('Released to the buyer'), t('Nobody had to prove anything for this release.')];
  if (c.status === 'Refunded') return [t('Refunded to the seller'), c.claim_hash ? t('The buyer showed no valid receipt in time.') : t('The buyer never claimed the USDC.')];
  if (c.status === 'Challenged') return [t('In dispute'), t('The buyer must show the bank’s receipt by {time}.', { time: clock(c.reveal_by) })];
  if (c.status === 'Claimed') return [t('The buyer says they paid'), t('The seller can still challenge.')];
  return [t('In progress'), t('The contract holds the USDC.')];
}

type DeliveryCheck = 'verified' | 'verified-archive' | 'unknown' | 'history-unavailable';
type Expected = Parameters<typeof delivered>[1];
let lastDelivery: { key: string; check: Promise<DeliveryCheck> } | undefined;
const inspectReference = (tx?: string) => tx ? link(`${EXPLORER}/tx/${tx}`, t('Inspect referenced transaction')) : nothing;

/** Stellar RPC keeps about a week of history. Older transactions are read from the explorer's archive. */
async function fromArchive(tx: string, expected: Expected): Promise<DeliveryCheck> {
  try {
    const response = await fetch(`${EXPLORER_API}/tx/${tx}`, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return 'history-unavailable';
    const operations = archivedEvents(tx, await response.json(), PASSPHRASE);
    return operations && delivered(operations, expected) ? 'verified-archive' : 'unknown';
  } catch {
    return 'history-unavailable';
  }
}

function deliveryStatus(id: string, o: Looked, escrow: string, tx?: string) {
  const fallback = t('Token delivery could not be verified for this order.');
  const decision = o.chain.status === 'Released' ? 'released' : 'refunded';
  const recipient = decision === 'released' ? o.buyer : o.seller;
  if (!tx || !recipient) return fallback;
  const key = [escrow, id, tx, decision, recipient, o.token, o.usdc].join(':');
  if (lastDelivery?.key !== key) {
    const expected: Expected = { escrow, order: BigInt(id), decision, recipient, token: o.token, principal: units(o.usdc) };
    const check = server.getTransaction(tx).then((result): DeliveryCheck | Promise<DeliveryCheck> => {
      if (result.status === 'NOT_FOUND') return fromArchive(tx, expected);
      return result.status === 'SUCCESS' && result.txHash === tx && delivered(result.events.contractEventsXdr, expected)
        ? 'verified' : 'unknown';
    }).catch(() => fromArchive(tx, expected));
    lastDelivery = { key, check };
  }
  return until(lastDelivery.check.then((status) => status === 'verified' || status === 'verified-archive'
    ? html`${status === 'verified' ? t('Token transfer verified on Stellar.') : t('Token transfer verified from the Stellar Expert archive. Stellar RPC no longer keeps this transaction.')} ${link(`${EXPLORER}/tx/${tx}`, t('Inspect token transfer'))}`
    : html`${fallback} ${status === 'history-unavailable' ? t('Transaction history is unavailable from this Stellar RPC.') : ''} ${inspectReference(tx)}`), t('Checking token delivery…'));
}

export function publicReceipt(hash: string) {
  const scope = parseReceiptPath(hash);
  if (!scope) return head(t('Receipt not found'), t('Open the receipt link from the order summary.'));
  const supplied = new URLSearchParams(hash.split('?')[1]).get('tx') ?? undefined;
  const linkedTx = isTransactionHash(supplied) ? supplied : undefined;
  const active = scope.escrow === deployment.contracts.escrow;
  const prior = priorReceiptDeployment(scope.escrow);
  if (!active && !prior) return head(t('Order receipt {id}', { id: scope.id }),
    t('This receipt points to a different Stellar testnet deployment.'), linkedTx, scope.escrow);
  const recordedTx = active ? recorded.find((r) => r.id === scope.id)?.settlementTx : prior?.settlements[scope.id];
  return lookedOrder(scope.id, true, recordedTx ?? linkedTx, scope.escrow);
}

export function lookedOrder(id: string | undefined, publicView = false, tx?: string, escrow = deployment.contracts.escrow) {
  const o = ordersFor(escrow).get(id), params = { id: id ?? '' };
  const active = escrow === deployment.contracts.escrow;
  const title = publicView ? t('Order receipt {id}', params) : t('Order {id}', params);
  if (!o || o === 'reading') return head(title, t('Reading the contract…'));
  if (o === 'missing') return head(t('Order not found'), t('The contract has no order with this number.'), tx, publicView ? escrow : undefined);
  if (o === 'unavailable') return head(title, active ? t('Testnet is not answering right now.') : t('The original escrow state is unavailable on Stellar RPC.'), tx, publicView ? escrow : undefined);
  const R = RAILS[o.rail], c = o.chain, [what, text] = story(o), over = ended(o);
  const warn = issuerTrustWarning(o.token, active ? KNOWN_USDC : priorReceiptDeployment(escrow)?.token ?? '');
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
        ${over ? html`<p class="body-s" aria-live="polite"><strong>${t('Token delivery')}</strong> ${deliveryStatus(id!, o, escrow, tx)}</p>`
          : track(o.usdc, 'none', marks?.length ?? 0)}
        <section class="rules"><dl>${publicView ? nothing : html`${account(t('Seller'), o.seller)}${account(t('Buyer'), o.buyer)}`}
          <div><dt>${t('Payment reference')}</dt><dd>${o.reference}</dd></div></dl>
          <p class="body-s muted">${t('Settlement status from Stellar testnet.')} ${link(`${EXPLORER}/contract/${escrow}`, t('Contract on Stellar Expert'))}</p>
          ${publicView && o.proven ? html`<p class="body-s muted">${t('The signed bank record was submitted on-chain to prove this payment.')}</p>` : nothing}
          ${publicView && active && recorded.some((r) => r.id === id) ? html`<p><a class="open" href=${`#/recorded/${id}`}>${t('View recorded transactions')}</a></p>` : nothing}</section>
        ${publicView && id ? html`<div class="row">${shareLink(id, true, tx, escrow)}${active ? html`<a class="open" href="#/engine/keys">${t('View registered bank keys')}</a>` : nothing}</div>` : nothing}
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">${t('Open your own order')}</a></div>
      </div>
      ${c.claim_hash ? receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, docHash: c.claim_hash, marks, stamp: o.proven ? { tone: 'verified', text: t('Verified') } : undefined })
        : html`<p class="blank">${t('The buyer has not claimed yet')}</p>`}
    </div></div>`);
}

/** The link to an order, sent with the phone's share sheet or copied. */
let sent = '';
async function share(path: string, title: string) {
  const url = `${location.origin}${location.pathname}${path}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void await navigator.share({ title: `Proof of Wire, ${title}`, url });
    await navigator.clipboard.writeText(url);
    sent = path; refresh();
    setTimeout(() => { if (sent === path) { sent = ''; refresh(); } }, 2500);
  } catch { /* closed the share sheet, or no clipboard: the address bar has the same link */ }
}
export const shareLink = (id: string, publicView = false, tx?: string, escrow = deployment.contracts.escrow) => {
  const path = publicView ? publicReceiptHref(id, escrow, tx) : `#/order/${id}`;
  const label = publicView ? t('Share receipt') : t('Share this order');
  const title = publicView ? t('Order receipt {id}', { id }) : t('Order {id}', { id });
  return html`<button type="button" class="open plain" @click=${() => void share(path, title)}>${sent === path ? icon.check() : icon.external()}${sent === path ? t('Link copied') : label}</button>`;
};
