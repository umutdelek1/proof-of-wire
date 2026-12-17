import { html } from 'lit-html';
import { RAILS } from '../config.ts';
import { fields, stamp, terminal } from '../orders.ts';
import { state, type Order } from '../store.ts';
import { amounts, icon, pill, rail, receipt, timeline, type Step } from '../ui.ts';
import { steps } from './order.ts';
import { recorded } from './shared.ts';

const card = (href: string, o: { rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string; steps?: Step[] }) => html`
  <a class="card" href=${href}>
    <span class="row between">${rail(o.rail)}${pill(o.status)}</span>
    ${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
    ${o.steps ? timeline(o.steps) : ''}
    <span class="row between"><span class="body-s muted">${o.foot}</span><span class="open">View order ${icon.arrow()}</span></span>
  </a>`;

const mine = (o: Order) => card(`#/order/${o.id}`, { ...o, status: o.chain.status, steps: steps(o, true), foot: `Order ${o.id}${terminal(o) ? '' : ', in progress'}` });

export function home() {
  const example = recorded.find((r) => r.rail === 0 && r.verdict?.ok)!;
  return html`
    <div class="hero">
      <div>
        <h1 class="display-xl" tabindex="-1">The bank already signed it. Stellar checks it.</h1>
        <p>Trade USDC for a bank transfer without screenshots or a referee. If the seller disputes, the contract reads the bank’s own signature and decides.</p>
        <a class="pow-btn pow-btn--primary as-button" href="#/new">Open an order</a>
        <p class="body-s muted">No wallet needed: this page makes two testnet accounts and you play both sides. Connect a wallet to play one side yourself.</p>
      </div>
      ${receipt({ issuer: RAILS[0].issuer, doc: RAILS[0].doc, code: 'MX', scheme: 'RS512', stamp: stamp({ ok: true }),
        fields: fields(0, { to: RAILS[0].seller, from: RAILS[0].buyer, amount: '1500.00', reference: example.reference, hash: '' }),
        note: `Synthetic bank key · testnet · recorded order ${example.id}` })}
    </div>
    ${state.orders.length ? html`<section><h2 class="heading">Your orders</h2><div class="cards">${state.orders.map(mine)}</div></section>` : ''}
    <section>
      <h2 class="heading">Recorded on testnet</h2>
      <p class="muted">Four orders our deploy workflow ran end to end. Every step opens on Stellar Expert.</p>
      <div class="cards">${recorded.map((r) => card(`#/recorded/${r.id}`, { ...r, foot: r.title }))}</div>
    </section>`;
}
