import { html, svg } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { rosette } from '../guilloche.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, button, checks, link, pill } from '../ui.ts';
import { watch } from '../pilot.ts';
import { proof, signedPrint } from './proof.ts';
import { recorded } from './shared.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK, Faster Payments' : 'Mexico, SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

export function home() {
  const engineId = deployment.contracts.engine;
  const print = signedPrint(), short = print && `${print.slice(0, 6)}…${print.slice(-4)}`;
  const seal = html`<svg class="seal" viewBox="0 0 200 200" aria-hidden="true">${svg`<path d=${print ? rosette(print) : ''}/>`}</svg>`;
  return html`
    <div class="stage">
      <h1 class="display-xl" tabindex="-1">The bank already signed it. <span>Stellar checks it.</span></h1>
      <div class="stage__side">
        <p>Trade USDC for a bank transfer without trusting a screenshot. If the seller disputes, the contract reads the bank’s own signature and decides.</p>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">Open an order</a>${button('secondary', 'Watch a dispute', () => void watch())}
          <span class="body-s muted stage__note">Real testnet transactions, no wallet needed.</span></div>
      </div>
      ${proof()}
    </div>
    ${state.orders.length ? html`<section class="side"><h2 class="display-l">Your orders</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: `Order ${o.id}${terminal(o) ? '' : ', in progress'}` }))}</ul></section>` : ''}
    <section class="course">
      <h2 class="display-l">The receipt stays private unless someone disputes it</h2>
      <ol>
        <li><b class="course__thing">300.00 <i>USDC</i></b><h3>The seller locks it</h3><p>It sits in the contract, not with us.</p></li>
        <li><b class="course__thing">1,500.00 <i>MXN</i></b><h3>The buyer pays by bank</h3><p>They post a bond first, and write the order’s reference in the transfer.</p></li>
        <li><b class="course__thing">${seal}<i>${short}</i></b><h3>The buyer claims</h3><p>Only the fingerprint of the bank’s record goes on-chain.</p></li>
      </ol>
      <svg class="split" viewBox="0 0 1072 72" preserveAspectRatio="none" aria-hidden="true"><path d="M1000 0V14Q1000 36 978 36H290Q268 36 268 58V72M1000 14Q1000 36 978 36H826Q804 36 804 58V72"/></svg>
      <div class="fork">
        <div class="end">
          <h3>Nobody disputes</h3>
          <p>The seller confirms, or lets the window close. The buyer gets the USDC. This is all the chain ever sees of the bank’s record:</p>
          <div class="end__print">${seal}<code>${short}</code></div>
        </div>
        <div class="end">
          <h3>The seller disputes</h3>
          <p>The buyer shows the record. The contract goes through it and pays the side that is right:</p>
          ${checks([['Same record the buyer claimed with', 'sha256'], ['Seller’s account, buyer’s account', 'both'], ['Exact amount', '1,500.00 MXN'], ['Names this order and no other', recorded[1].reference],
            ['Paid in time', 'in window'], ['Signed by a registered bank', 'RS512'], ['Not used before', 'one use']].map(([text, why]) => ({ text, why, ok: true })))}
        </div>
      </div>
    </section>
    <section class="side">
      <div><h2 class="display-l">Four orders already on testnet</h2><p class="muted">Open one to see every step and its transaction.</p></div>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: r.title }))}</ul>
    </section>
    <section class="side facts">
      <div><h2 class="display-l">Check us, too</h2><p class="muted">You should not have to trust this page either.</p></div>
      <dl>
        <div><dt>The contracts</dt><dd>Live on Stellar testnet. ${link(`${EXPLORER}/contract/${engineId}`, 'See the engine')}</dd></div>
        <div><dt>The signature check</dt><dd>Passes all 622 RSA test vectors from Google’s Wycheproof. ${link(`${REPO}/tree/main/verifier`, 'See the code')}</dd></div>
        <div><dt>The tests</dt><dd>132, many of them attacks that once worked. ${link(`${REPO}/blob/main/SECURITY.md`, 'See what we closed')}</dd></div>
        <div><dt>What is missing</dt><dd>The banks here are synthetic and nobody has audited this. You still trust whoever registers the bank keys.</dd></div>
      </dl>
    </section>`;
}
