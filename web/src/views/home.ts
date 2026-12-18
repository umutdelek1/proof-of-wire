import { html } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, button, link, pill, seal } from '../ui.ts';
import { watch } from '../pilot.ts';
import { proof, tabs } from './proof.ts';
import { recorded } from './shared.ts';
import { m, t } from '../i18n.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK · Faster Payments' : 'MX · SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

const facts: [string, string, string][] = [
  ['136', m('contract tests'), 'blob/main/SECURITY.md'],
  ['26 / 26', m('planted bugs caught'), 'blob/main/tools/mutants.py'],
  ['622', m('Wycheproof vectors passed'), 'tree/main/verifier'],
  ['0', m('differences from OpenSSL in 20,000 cases'), 'blob/main/tools/compare_openssl.py'],
];

const KINDS = [['mx_demo_banxico', 'RS512', m('Mexico, SPEI receipt')], ['gb_demo_bank', 'PS256', m('UK, Open Banking')], ['in_irp', 'RS256', m('India, e-invoice')],
  ['sa_zatca', 'ES256K', m('Saudi Arabia, e-invoice')], ['es256', 'ES256', m('P-256 bank message')]] as const;

export function home() {
  return html`
    <div class="stage hero" data-theme="dark">
      <div class="backdrop" aria-hidden="true"></div>
      <div class="hero__say">
        <h1 class="display-xl" tabindex="-1">${t('The bank already signed it.')} <span>${t('Stellar checks it.')}</span></h1>
        <p>${t('Trade USDC for a bank transfer. In a dispute, the contract reads the bank’s own signature.')}</p>
        <div class="row"><a class="pow-btn pow-btn--primary as-button" href="#/new">${t('Open an order')}</a>${button('secondary', t('Watch a dispute'), () => void watch())}</div>
        <div class="hero__pick"><span>${t('What does the buyer show the contract?')}</span>${tabs()}</div>
      </div>
      ${proof()}
    </div>
    ${state.orders.length ? html`<section><h2 class="heading">${t('Your orders')}</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: t(terminal(o) ? 'Order {id}' : 'Order {id}, in progress', { id: o.id }) }))}</ul></section>` : ''}
    <section class="split5"><div><h2 class="display-l">${t('One engine, five kinds of signature')}</h2>
        <div class="row"><a class="pow-btn pow-btn--secondary as-button" href="#/engine">${t('Verify them')}</a>
        <a class="pow-btn pow-btn--secondary as-button" href="#/engine/build">${t('Use it in your contract')}</a></div></div>
      <ul class="prints">${KINDS.map(([id, name, doc]) => html`<li>${seal(deployment.keys[id].key_id)}<b>${name}</b><span>${t(doc)}</span></li>`)}</ul></section>
    <section class="bleed sun"><h2 class="display-l">${t('Pesos in the bank, pesos on Stellar. The admin key cannot print more.')}</h2>
      <p class="equals"><span><b>1,500.00</b> MXN ${t('in the bank')}</span><i aria-label=${t('equals')}>=</i><span><b>1,500.00</b> wMXN ${t('minted')}</span></p>
      <a class="pow-btn as-button ink-btn" href="#/mint">${t('Try to break it')}</a></section>
    <section><h2 class="display-l">${t('Already settled on testnet')}</h2>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: t(r.title) }))}</ul></section>
    <section class="bleed night" data-theme="dark"><h2 class="display-l">${t('Do not trust this page. Check it.')}</h2>
      <ul class="proofs">${facts.map(([n, text, path]) => html`<li><a href=${`${REPO}/${path}`} target="_blank" rel="noopener"><b>${n}</b><span>${t(text)}</span></a></li>`)}</ul>
      <p class="muted body-s">${t('Not audited. The banks here are synthetic, and you still trust whoever registers the bank keys.')} <a class="link" href="#/engine/keys">${t('See who')}</a> &nbsp; ${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, t('Contract on Stellar Expert'))}</p></section>`;
}
