import { html } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, link, pill } from '../ui.ts';
import { proof } from './proof.ts';
import { recorded } from './shared.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK, Faster Payments' : 'Mexico, SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

export function home() {
  const engineId = deployment.contracts.engine;
  return html`
    <div class="lead">
      <h1 class="display-xl" tabindex="-1">The bank already signed it. <span>Stellar checks it.</span></h1>
      <div class="lead__side">
        <p>Trade USDC for a bank transfer without trusting a screenshot. If the seller disputes, the contract reads the bank’s own signature and decides.</p>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">Open an order</a><span class="body-s muted">On testnet. No wallet needed.</span></div>
      </div>
    </div>
    ${proof()}
    ${state.orders.length ? html`<section><h2 class="heading">Your orders</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: `Order ${o.id}${terminal(o) ? '' : ', in progress'}` }))}</ul></section>` : ''}
    <section class="course">
      <h2 class="heading">How an order runs</h2>
      <ol>
        <li><h3>The seller locks USDC</h3><p>It sits in the contract, not with us.</p></li>
        <li><h3>The buyer pays by bank</h3><p>They post a bond first, and write the order’s reference in the transfer.</p></li>
        <li><h3>The buyer claims</h3><p>Only the fingerprint of the bank’s record goes on-chain.</p></li>
      </ol>
      <div class="fork">
        <div><h3>Nobody disputes</h3><p>The seller confirms, or lets the window close. The buyer gets the USDC, and the bank’s record is never published.</p></div>
        <div><h3>The seller disputes</h3><p>The buyer shows the record. The contract checks the signature, accounts, amount, reference and time, then pays the side that is right.</p></div>
      </div>
    </section>
    <section>
      <h2 class="heading">Four orders already on testnet</h2>
      <p class="muted">Open one to see every step and its transaction.</p>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: r.title }))}</ul>
    </section>
    <section class="facts">
      <h2 class="heading">Check us, too</h2>
      <dl>
        <div><dt>The contracts</dt><dd>Live on Stellar testnet. ${link(`${EXPLORER}/contract/${engineId}`, 'See the engine')}</dd></div>
        <div><dt>The signature check</dt><dd>Passes all 622 RSA test vectors from Google’s Wycheproof. ${link(`${REPO}/tree/main/verifier`, 'See the code')}</dd></div>
        <div><dt>The tests</dt><dd>132, many of them attacks that once worked. ${link(`${REPO}/blob/main/SECURITY.md`, 'See what we closed')}</dd></div>
        <div><dt>What is missing</dt><dd>The banks here are synthetic and nobody has audited this. You still trust whoever registers the bank keys.</dd></div>
      </dl>
    </section>`;
}
