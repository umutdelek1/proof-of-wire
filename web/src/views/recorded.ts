import { html } from 'lit-html';
import { RAILS, deployment } from '../config.ts';
import { checklist, readOrder, stamp } from '../orders.ts';
import { refresh } from '../store.ts';
import { amounts, pill, rail, receipt, stage, timeline, track, type Step } from '../ui.ts';
import { recorded, txTable } from './shared.ts';
import { t, th } from '../i18n.ts';

const live: Record<string, string> = {};
export async function enterRecorded(id: string) {
  if (live[id]) return;
  try { live[id] = (await readOrder(deployment.contracts.escrow, id)).status; } catch { live[id] = 'unavailable'; }
  refresh();
}

export function recordedOrder(id: string) {
  const r = recorded.find((x) => x.id === id);
  if (!r) return stage(html`<h1 class="display-l" tabindex="-1">${t('Order not found')}</h1>`);
  const R = RAILS[r.rail];
  const facts = { to: R.seller, from: R.buyer, amount: r.fiat, reference: r.reference, hash: '' };
  const names = ['Open', 'Taken', 'Paid', 'Claimed', ...(r.disputed ? ['Challenged', ...(r.verdict?.ok ? ['Proven'] : [])] : []), r.status];
  const line: Step[] = names.map((name) => ({ name: t(name), state: 'done' }));
  return html`
    ${stage(html`
      <div class="row between"><div><a class="open" href="#/">${t('All orders')}</a><div class="row"><h1 class="display-l" tabindex="-1">${t('Recorded order {id}', { id: r.id })}</h1>${pill(r.status)}</div></div>
        <div class="deal">${amounts(r.usdc, r.fiat, R.fiat)}${rail(r.rail)}</div></div>
      <div class="panel" data-theme="dark">${timeline(line)}
      <div class="bench">
        <div class="col">
          <section class="act"><h2 class="act__title">${t(r.title)}</h2>
            <p>${!live[r.id] ? t('Reading the contract…') : live[r.id] === 'unavailable' ? t('Testnet is not answering right now.')
              : th('The contract says {status}, read just now.', { status: html`<code>${live[r.id]}</code>` })}</p>
            <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">${t('Run this yourself')}</a></div></section>
          ${track(r.usdc, r.status === 'Refunded' ? 'seller' : 'buyer')}
        </div>
        ${receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, stamp: stamp(r.verdict),
          marks: r.verdict && checklist(r.rail, facts, r.verdict) })}
      </div></div>`)}
    <section><h2 class="heading">${t('Transactions')}</h2>${txTable(r.txs, t('Transactions of this order'))}</section>`;
}
