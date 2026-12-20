import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/space-grotesk/latin-600.css';
import '../../design/tokens.css';
import '../../design/components.css';
import './style.css';
import { html, render } from 'lit-html';
import { unsafeHTML } from 'lit-html/directives/unsafe-html.js';
import markSvg from '../../design/logos/pow-mark-on-dark.svg?raw';
import { explain, reconcileIntents } from './chain.ts';
import { REPO, deployment } from './config.ts';
import { job, run } from './job.ts';
import { INTENT_PREFIX } from './intent.ts';
import { PendingTransactionError } from './patient.ts';
import { createOrderSyncPolicy, parseQueryParams, parseRoute } from './safety.ts';
import { scrollbar } from './scrollbar.ts';
import { sync, terminal } from './orders.ts';
import { LANGUAGE_KEY, onChange, refresh, refreshSavedState, reset, save, setLanguage, state } from './store.ts';
import { button, link, notice } from './ui.ts';
import { engineView } from './views/engine.ts';
import { home } from './views/home.ts';
import { look, lookReceipt, publicReceipt } from './views/look.ts';
import { enterMint, mintView } from './views/mint.ts';
import { newOrder } from './views/new.ts';
import { order } from './views/order.ts';
import { enterHome } from './views/proof.ts';
import { enterRegistry } from './views/registry.ts';
import { enterRecorded, proofCenter, recordedOrder } from './views/recorded.ts';
import { connect, disconnect, wallet } from './wallet.ts';
import { lang, t } from './i18n.ts';

/** Inline, not an image, so that it can write itself once: the bank's signature, then the tick. */
const logo = unsafeHTML(markSvg.replace('<svg ', '<svg class="mark" aria-hidden="true" ').replace(/<title>.*<\/title>/, ''));

const root = document.getElementById('app')!;
const route = () => parseRoute(location.hash);
let intentError: string | undefined;

function view() {
  const [page, id] = route();
  if (page === 'new') return newOrder();
  if (page === 'order') return order(id);
  if (page === 'receipt') return publicReceipt(location.hash);
  if (page === 'recorded') return recordedOrder(id);
  if (page === 'proof-center') return proofCenter();
  if (page === 'mint') return mintView();
  if (page === 'engine') return engineView();
  return home();
}
const nav = (href: string, text: string, pages: string[]) => html`<a href=${href} aria-current=${pages.includes(route()[0]) ? 'page' : 'false'}>${text}</a>`;

function draw() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.lang = lang();
  const dark = state.theme === 'dark';
  render(html`
    <a class="skip" href="#main" @click=${(e: Event) => { e.preventDefault(); document.querySelector('h1')?.focus(); }}>${t('Skip to content')}</a>
    <header class="top" data-theme="dark"><div class="wrap">
      <a class="pow-wordmark" href="#/">${logo}Proof of Wire</a>
      <nav aria-label=${t('Main')}>${nav('#/', t('Orders'), ['', 'new', 'order', 'receipt', 'recorded'])}${nav('#/mint', t('Mint'), ['mint'])}${nav('#/engine', t('Engine'), ['engine'])}</nav>
      <div class="langs" role="group" aria-label=${t('Language')}>${(['en', 'es'] as const).map((l) => html`<button type="button" lang=${l} aria-label=${l === 'en' ? 'English' : 'Español'} aria-pressed=${String(lang() === l)} @click=${() => setLanguage(l)}>${l.toUpperCase()}</button>`)}</div>
      <div class="wallet">${wallet.address
        ? html`<span class="pow-hash" title=${wallet.address}>${wallet.name} ${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}</span>${button('ghost', t('Disconnect'), () => run(t('Disconnecting'), disconnect), { disabled: !!job.busy })}`
        : button('secondary', t('Connect wallet'), () => { connect().catch((e) => { const m = String(e?.message ?? e); if (!/closed/i.test(m)) { wallet.error = m; refresh(); } }); }, { id: 'connect', disabled: !!job.busy })}</div>
    </div></header>
    <main id="main"><div class="wrap">${wallet.error ? notice('refused', wallet.error) : ''}${intentError ? notice('refused', intentError) : ''}${view()}</div></main>
    <footer class="foot"><div class="wrap">
      <p class="body-s muted">${t('Stellar testnet only. Bank keys, accounts and payments are synthetic. Contracts deployed {date}.', { date: deployment.generated_at.slice(0, 10) })}</p>
      ${link(REPO, t('Source code'))}
      ${button('ghost', t(dark ? 'Light theme' : 'Dark theme'), () => { state.theme = dark ? 'light' : 'dark'; void save(); })}
      ${state.session ? button('ghost', t('Reset demo accounts'), () => { if (confirm(t('Forget the demo accounts, orders and mint kept in this browser?'))) void run(t('Reset demo accounts'), async () => { await reset(); location.hash = '#/'; }); }, { disabled: !!job.busy }) : ''}
    </div></footer>`, root);
}

function enter() {
  const [page, id] = route();
  if (!job.busy) job.error = undefined;
  if (!page) enterHome();
  if (page === 'recorded') void enterRecorded(id);
  if (page === 'mint') void enterMint();
  if (page === 'engine') void enterRegistry();
  void poll(true);
  refresh();
}
const syncPolicy = createOrderSyncPolicy(terminal);

let checkingIntents = false;
/** Reconcile the journal on every page and keep the displayed order fresh. */
async function poll(force = false) {
  if (document.hidden && !force) return;
  if (!job.busy && !checkingIntents) {
    checkingIntents = true;
    let error: string | undefined;
    void reconcileIntents((e) => { if (!(e instanceof PendingTransactionError)) error ??= explain(e); }, () => !!job.busy).then((completed) => {
      if (error !== intentError) { intentError = error; refresh(); }
      if (completed && route()[0] === 'mint') void enterMint();
    }).finally(() => { checkingIntents = false; });
  }
  const [page, id] = route();
  if (page === 'receipt') return lookReceipt(location.hash);
  const o = page === 'order' ? state.orders.find((x) => x.id === id) : undefined;
  if (page === 'order' && !o) return look(id);
  if (!o || job.busy) return;
  await syncPolicy.syncIfNeeded(o, sync).catch(() => {});
}
setInterval(() => { if (route()[0] === 'order') refresh(); }, 1000);
setInterval(poll, 5000);

/** A new page starts at its top, or at the part its address names (#/engine/keys). */
function arrive() {
  const [page, part] = route(), at = page === 'engine' && part ? document.getElementById(part) : null;
  if (at) return at.scrollIntoView();
  scrollTo(0, 0);
  document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}

const theme = parseQueryParams(location.search).get('theme');
if (theme === 'dark' || theme === 'light') state.theme = theme;
onChange(draw);
addEventListener('storage', (event) => {
  if (event.key === null || event.key === LANGUAGE_KEY || event.key.startsWith(INTENT_PREFIX) || event.key === 'proof-of-wire/v2') {
    try { refreshSavedState(); } catch (e) { intentError = explain(e); refresh(); }
    void poll();
  }
});
addEventListener('hashchange', () => {
  enter();
  requestAnimationFrame(() => requestAnimationFrame(arrive));
});
draw();
enter();
scrollbar();
if (route()[0] === 'engine' && route()[1]) requestAnimationFrame(() => requestAnimationFrame(arrive));
