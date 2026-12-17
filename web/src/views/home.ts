import { html } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, button, link, pill, seal } from '../ui.ts';
import { watch } from '../pilot.ts';
import { proof } from './proof.ts';
import { recorded } from './shared.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK · Faster Payments' : 'MX · SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

const facts: [string, string, string][] = [
  ['132', 'contract tests', 'blob/main/SECURITY.md'],
  ['26 / 26', 'planted bugs caught', 'blob/main/tools/mutants.py'],
  ['622', 'Wycheproof vectors passed', 'tree/main/verifier'],
  ['0', 'differences from OpenSSL in 20,000 cases', 'blob/main/tools/compare_openssl.py'],
];

export function home() {
  return html`
    <div class="stage hero">
      <div class="backdrop" aria-hidden="true"></div>
      <h1 class="display-xl" tabindex="-1">The bank already signed it. <span>Stellar checks it.</span></h1>
      <div class="hero__side"><p>Trade USDC for a bank transfer. In a dispute, the contract reads the bank’s own signature.</p>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">Open an order</a>${button('secondary', 'Watch a dispute', () => void watch())}</div></div>
      ${proof()}
    </div>
    ${state.orders.length ? html`<section><h2 class="heading">Your orders</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: `Order ${o.id}${terminal(o) ? '' : ', in progress'}` }))}</ul></section>` : ''}
    <section><h2 class="heading">Recorded on testnet</h2>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: r.title }))}</ul></section>
    <section><h2 class="heading">The same check, two more ways</h2>
      <div class="ways">
        <a href="#/mint"><b>Mint</b><span>A peso stablecoin its admin key cannot print</span>
          <div class="ways__eq"><span class="pow-amount__v">1,500.00</span> MXN in the bank <i aria-hidden="true">=</i> <span class="pow-amount__v">1,500.00</span> wMXN</div></a>
        <a href="#/engine"><b>Engine</b><span>One contract, five kinds of signature</span>
          <div class="ways__seals">${Object.values(deployment.keys).slice(0, 5).map((k) => seal(k.key_id))}</div></a>
      </div></section>
    <section><h2 class="heading">Check it yourself</h2>
      <ul class="proofs">${facts.map(([n, text, path]) => html`<li><a href=${`${REPO}/${path}`} target="_blank" rel="noopener"><b>${n}</b><span>${text}</span></a></li>`)}</ul>
      <p class="muted body-s">Not audited. The banks here are synthetic, and you still trust whoever registers the bank keys. ${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, 'Contract on Stellar Expert')}</p></section>`;
}
