import { html } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, button, link, pill } from '../ui.ts';
import { watch } from '../pilot.ts';
import { proof } from './proof.ts';
import { recorded } from './shared.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK · Faster Payments' : 'MX · SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

const how: [string, string][] = [
  ['Seller locks USDC', 'In the contract'],
  ['Buyer pays by bank', 'With the order’s reference'],
  ['Buyer claims', 'Only a hash goes on-chain'],
  ['Contract settles', 'In a dispute, the bank’s signature decides'],
];

export function home() {
  return html`
    <div class="stage hero">
      <div class="backdrop" aria-hidden="true"></div>
      <div class="hero__say">
        <h1 class="display-xl" tabindex="-1">The bank already signed it. <span>Stellar checks it.</span></h1>
        <p>Trade USDC for a bank transfer. If there is a dispute, the contract checks the bank’s signature.</p>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">Open an order</a>${button('secondary', 'Watch a dispute', () => void watch())}</div>
        <p class="body-s muted">Runs on testnet. No wallet needed.</p>
      </div>
      ${proof()}
    </div>
    ${state.orders.length ? html`<section><h2 class="heading">Your orders</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: `Order ${o.id}${terminal(o) ? '' : ', in progress'}` }))}</ul></section>` : ''}
    <section><h2 class="heading">How an order runs</h2>
      <ol class="course">${how.map(([t, d]) => html`<li><h3>${t}</h3><p>${d}</p></li>`)}</ol></section>
    <section><h2 class="heading">Recorded on testnet</h2>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: r.title }))}</ul></section>
    <section class="facts"><h2 class="heading">Check it yourself</h2>
      <p class="row">${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, 'Contract on Stellar Expert')}${link(`${REPO}/tree/main/verifier`, 'Verifier, 622 Wycheproof vectors')}${link(`${REPO}/blob/main/SECURITY.md`, 'Security notes, 132 tests')}</p>
      <p class="muted body-s">Not audited. The banks here are synthetic, and you still trust whoever registers the bank keys.</p></section>`;
}
