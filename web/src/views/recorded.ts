import { html } from 'lit-html';
import { RAILS, deployment } from '../config.ts';
import { checklist, fields, readOrder, stamp } from '../orders.ts';
import { refresh } from '../store.ts';
import { amounts, checks, pill, rail, receipt, stage, timeline, type Step } from '../ui.ts';
import { recorded, txTable } from './shared.ts';

const live: Record<string, string> = {};
export async function enterRecorded(id: string) {
  if (live[id]) return;
  try { live[id] = (await readOrder(deployment.contracts.escrow, id)).status; } catch { live[id] = 'unavailable'; }
  refresh();
}

export function recordedOrder(id: string) {
  const r = recorded.find((x) => x.id === id);
  if (!r) return stage(html`<h1 class="display-l" tabindex="-1">Order not found</h1>`);
  const R = RAILS[r.rail];
  const facts = { to: R.seller, from: R.buyer, amount: r.fiat, reference: r.reference, hash: '' };
  const names = ['Open', 'Taken', 'Paid', 'Claimed', ...(r.disputed ? ['Challenged', ...(r.verdict?.ok ? ['Proven'] : [])] : []), r.status];
  const line: Step[] = names.map((name) => ({ name, state: 'done' }));
  return html`
    ${stage(html`
      <div class="row between"><div><a class="open" href="#/">All orders</a><h1 class="display-l" tabindex="-1">Recorded order ${r.id}</h1></div>${pill(r.status)}</div>
      <div class="deal">${amounts(r.usdc, r.fiat, R.fiat)}${rail(r.rail)}</div>
      ${timeline(line)}
      <div class="bench">
        <div class="col">
          <section class="act"><h2 class="act__title">${r.title}</h2>
            <p>${!live[r.id] ? 'Reading the contract…' : live[r.id] === 'unavailable' ? 'Testnet did not answer just now. The transactions below still open on Stellar Expert.'
              : html`The contract says <code>${live[r.id]}</code>, read from testnet just now.`}</p>
            <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">Run this yourself</a></div></section>
          ${r.verdict ? html`<div class="tick">${checks(checklist(r.rail, facts, r.verdict))}</div>` : ''}
        </div>
        ${receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, fields: r.disputed ? fields(r.rail, facts) : undefined, stamp: stamp(r.verdict) })}
      </div>`)}
    <section class="side"><div><h2 class="display-l">On testnet</h2><p class="muted">Recorded by our deploy workflow.</p></div>${txTable(r.txs, 'Transactions of this order')}</section>`;
}
