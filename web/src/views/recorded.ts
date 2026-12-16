import { html } from 'lit-html';
import { RAILS, deployment } from '../config.ts';
import { checklist, fields, readOrder, stamp } from '../orders.ts';
import { refresh } from '../store.ts';
import { amounts, checks, icon, pill, rail, receipt, timeline, type Step } from '../ui.ts';
import { recorded, txTable } from './shared.ts';

const live: Record<string, string> = {};
export async function enterRecorded(id: string) {
  if (live[id]) return;
  try { live[id] = (await readOrder(deployment.contracts.escrow, id)).status; } catch { live[id] = 'unavailable'; }
  refresh();
}

export function recordedOrder(id: string) {
  const r = recorded.find((x) => x.id === id);
  if (!r) return html`<h1 class="heading" tabindex="-1">Order not found</h1>`;
  const R = RAILS[r.rail];
  const facts = { to: R.seller, from: R.buyer, amount: r.fiat, reference: `BYB${r.id}`, hash: '' };
  const names = ['Open', 'Taken', 'Paid', 'Claimed', ...(r.disputed ? ['Challenged', ...(r.verdict?.ok ? ['Proven'] : [])] : []), r.status];
  const line: Step[] = names.map((name) => ({ name, state: 'done' }));
  return html`
    <div class="row between"><div><a class="open" href="#/">All orders</a><h1 class="heading" tabindex="-1">Recorded order ${r.id}</h1><p class="muted">${r.title}</p></div>${pill(r.status)}</div>
    <div class="two">
      <div class="col">
        <div class="card">${rail(r.rail)}${amounts(r.usdc, r.fiat, R.fiat)}${timeline(line)}</div>
        <section><h2 class="title">On testnet</h2>${txTable(r.txs, 'Transactions of this order')}
          <p class="body-s muted">${!live[r.id] ? 'Reading the contract…' : live[r.id] === 'unavailable' ? 'Testnet did not answer just now. The links above still open on Stellar Expert.'
            : html`The contract says <code>${live[r.id]}</code>, read from testnet just now.`}</p></section>
        <p><a class="open" href="#/new">Run this yourself ${icon.arrow()}</a></p>
      </div>
      <div class="col">
        ${receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, fields: r.disputed ? fields(r.rail, facts) : undefined, stamp: stamp(r.verdict) })}
        ${r.verdict ? html`<div class="tick">${checks(checklist(r.rail, facts, r.verdict))}</div>` : ''}
      </div>
    </div>`;
}
