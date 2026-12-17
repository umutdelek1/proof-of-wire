import { html } from 'lit-html';
import { SESSION_STEPS } from '../chain.ts';
import { RAILS, REVEAL, WINDOW, type Rail } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { buyerBond, open, type Draft } from '../orders.ts';
import { refresh, state } from '../store.ts';
import { button, fromUnits, progress, stage } from '../ui.ts';
import { pilot } from '../pilot.ts';
import { wallet } from '../wallet.ts';

const draft: Draft = { rail: 0, usdc: '300.00', fiat: RAILS[0].defaultFiat, walletRole: 'buyer' };
const problem = (v: string, max: number) => (!/^\d{1,6}(\.\d{1,2})?$/.test(v) || Number(v) <= 0 ? 'Enter an amount like 300.00' : Number(v) > max ? `The demo allows up to ${max.toLocaleString('en-US')}` : '');

const field = (id: string, label: string, unit: string, value: string, set: (v: string) => void, error: string) => html`
  <label class="field" for=${id}><span class="label">${label}</span>
    <div><input id=${id} inputmode="decimal" autocomplete="off" .value=${value} aria-invalid=${String(!!error)} aria-describedby=${`${id}-e`}
      @input=${(e: Event) => { set((e.target as HTMLInputElement).value.trim()); refresh(); }}><span>${unit}</span></div>
    <span class="body-s muted" id=${`${id}-e`}>${error}</span></label>`;

export function newOrder() {
  const R = RAILS[draft.rail];
  const bad = [problem(draft.usdc, 5000), problem(draft.fiat, 100000)];
  const pick = (r: Rail) => { draft.rail = r; draft.fiat = RAILS[r].defaultFiat; refresh(); };
  const preparing = !!job.busy && state.session?.stage !== 3;
  const ok = !bad.some(Boolean) && !pilot.on;
  return stage(html`
    <div><h1 class="display-l" tabindex="-1">Open an order</h1>
      <p class="stage__lede">The seller locks USDC in the contract and waits for a bank transfer.</p></div>
    <div class="two">
      <form class="card" @submit=${(e: Event) => { e.preventDefault(); if (ok) go(); }}>
        <fieldset ?disabled=${!!job.busy}><legend class="label">Bank rail</legend>
          <div class="choices">${([0, 1] as Rail[]).map((r) => html`<label class="choice"><input type="radio" name="rail" value=${r} .checked=${draft.rail === r} @change=${() => pick(r)}>
            <b>${RAILS[r].code} · ${RAILS[r].short}</b><span class="body-s muted">${r ? 'Open Banking response, signed by the payer’s bank' : 'CEP receipt, signed by the receiving bank'}</span></label>`)}</div></fieldset>
        <fieldset ?disabled=${!!job.busy}><div class="fields">
          ${field('usdc', 'Seller locks', 'USDC', draft.usdc, (v) => { draft.usdc = v; }, bad[0])}
          ${field('fiat', 'Buyer pays', R.fiat, draft.fiat, (v) => { draft.fiat = v; }, bad[1])}</div></fieldset>
        ${wallet.address ? html`<fieldset ?disabled=${!!job.busy}><legend class="label">Your wallet plays</legend>
          <div class="choices">${(['buyer', 'seller'] as const).map((w) => html`<label class="choice"><input type="radio" name="role" value=${w} .checked=${draft.walletRole === w}
            @change=${() => { draft.walletRole = w; refresh(); }}><b>${w === 'buyer' ? 'The buyer' : 'The seller'}</b><span class="body-s muted">${w === 'buyer' ? 'Pays by bank, gets the USDC' : 'Locks the USDC, gets the transfer'}</span></label>`)}</div></fieldset>` : ''}
        <div class="row">${button('primary', 'Open order', go, { disabled: !ok || !!job.busy, id: 'open' })}</div>
        ${feedback()}
      </form>
      <div class="col">
        ${preparing ? html`<section><h2 class="title">Setting up your demo, once</h2>${progress(SESSION_STEPS, state.session?.stage ?? 0, true)}</section>` : html`
        <section class="rules"><h2 class="act__title">The rules this contract enforces</h2>
          <p>The buyer posts a ${ok ? fromUnits(buyerBond(draft.usdc)) : '20%'} USDC bond to take the order.</p>
          <p>After the buyer claims, the seller has ${WINDOW} seconds to challenge. Real orders would use hours.</p>
          <p>If challenged, the buyer has ${REVEAL} seconds to show the signed document.</p>
          <p class="muted">USDC here is a test asset made in this browser, not Circle’s. Bank accounts and payments are synthetic.</p></section>`}
      </div>
    </div>`);
}

function go() {
  const d: Draft = { ...draft, usdc: fix(draft.usdc), fiat: fix(draft.fiat) };
  run(wallet.address ? 'Opening the order. Check your wallet for a signature' : 'Opening the order on testnet', async () => {
    const o = await open(d);
    location.hash = `#/order/${o.id}`;
  });
}
const fix = (v: string) => Number(v).toFixed(2);
