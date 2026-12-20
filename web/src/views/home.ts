import { html } from 'lit-html';
import { EXPLORER, RAILS, REPO, deployment } from '../config.ts';
import { terminal } from '../orders.ts';
import { state } from '../store.ts';
import { amounts, button, link, pill, seal } from '../ui.ts';
import { watch } from '../pilot.ts';
import { proof, tabs } from './proof.ts';
import { KINDS, recorded } from './shared.ts';
import { m, t } from '../i18n.ts';

type Entry = { href: string; rail: 0 | 1; usdc: string; fiat: string; status: string; foot: string };
const entry = (o: Entry) => html`<li><a href=${o.href}>
  <span class="entry__rail">${o.rail ? 'UK · Faster Payments' : 'MX · SPEI'}</span>${amounts(o.usdc, o.fiat, RAILS[o.rail].fiat)}
  <span class="entry__foot">${o.foot}</span>${pill(o.status)}</a></li>`;

const facts: [string, string, string][] = [
  ['202', m('contract tests'), 'blob/main/SECURITY.md'],
  ['26 / 26', m('planted bugs caught'), 'blob/main/tools/mutants.py'],
  ['621', m('Wycheproof vectors passed'), 'tree/main/verifier'],
  ['0', m('differences from OpenSSL in 20,000 cases'), 'blob/main/tools/compare_openssl.py'],
];

export function home() {
  return html`
    <div class="stage hero" data-theme="dark">
      <div class="backdrop" aria-hidden="true"></div>
      <div class="hero__say">
        <h1 class="display-xl" tabindex="-1">${t('The bank already signed it.').replace(/ (\S+)$/, '\u00a0$1')} <span>${t('Stellar checks it.')}</span></h1>
        <p>${t('Resolve disputed USDC trades with bank-signed payment records.')}</p>
        <div class="hero__actions"><div class="row">${button('primary', t('Watch a dispute'), () => void watch())}<a class="pow-btn pow-btn--secondary as-button" href="#/new">${t('Open an order')}</a></div>
          <small class="body-s muted">${t('Live on Stellar testnet. No wallet needed for the guided demo.')}</small></div>
        <div class="hero__pick"><span>${t('Which sample receipt should release the USDC?')}</span>${tabs()}</div>
      </div>
      ${proof()}
    </div>
    ${state.orders.length ? html`<section><h2 class="heading">${t('Your orders')}</h2><ul class="ledger">${state.orders.map((o) =>
      entry({ ...o, href: `#/order/${o.id}`, status: o.chain.status, foot: t(terminal(o) ? 'Order {id}' : 'Order {id}, in progress', { id: o.id }) }))}</ul></section>` : ''}
    <section><div class="row between"><h2 class="display-l">${t('Already settled on testnet')}</h2><a class="open" href="#/proof-center">${t('Proof Center')}</a></div>
      <ul class="ledger">${recorded.map((r) => entry({ ...r, href: `#/recorded/${r.id}`, foot: t(r.title) }))}</ul></section>
    <section class="split5"><div><h2 class="display-l">${t('One verification engine for escrow and mint')}</h2>
        <div class="row"><a class="pow-btn pow-btn--secondary as-button" href="#/engine">${t('Verify sample signatures')}</a>
        <a class="pow-btn pow-btn--secondary as-button" href="#/engine/build">${t('Use it in your contract')}</a></div></div>
      <ul class="prints">${Object.values(KINDS).map((k) => html`<li>${seal(k.id)}<b>${t(k.place)}</b><span>${t(k.doc)}, ${k.scheme}</span></li>`)}</ul>
      <p>${link(`${REPO}/blob/main/adapters/trustless-work/TESTNET.md`, t('Independent testnet run using Trustless Work’s public escrow'))}</p></section>
    <section class="split5"><div><h2 class="display-l">${t('Another use for payment proofs: PoW Mint')}</h2>
      <a class="pow-btn pow-btn--secondary as-button" href="#/mint">${t('Explore PoW Mint')}</a></div>
      <p>${t('A verified bank deposit can issue a matching amount of demo wMXN.')}</p></section>
    <section class="bleed night" data-theme="dark"><h2 class="display-l">${t('Do not trust this page. Check it.')}</h2>
      <ul class="proofs">${facts.map(([n, text, path]) => html`<li><a href=${`${REPO}/${path}`} target="_blank" rel="noopener"><b>${n}</b><span>${t(text)}</span></a></li>`)}</ul>
      <p class="muted body-s">${t('Not audited. The banks here are synthetic, and you still trust whoever registers the bank keys.')} <a class="link" href="#/engine/keys">${t('See who')}</a> &nbsp; ${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, t('Contract on Stellar Expert'))}</p></section>`;
}
