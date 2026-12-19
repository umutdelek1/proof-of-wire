import { html } from 'lit-html';
import { SESSION_STEPS } from '../chain.ts';
import { RAILS, REVEAL, WINDOW, type Rail } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { buyerBond, open, type Draft } from '../orders.ts';
import { refresh, state } from '../store.ts';
import { button, fromUnits, progress, stage } from '../ui.ts';
import { pilot } from '../pilot.ts';
import { wallet } from '../wallet.ts';
import { t } from '../i18n.ts';

let draft: Draft;
const problem = (v: string, max: number) => (!/^\d{1,6}(\.\d{1,2})?$/.test(v) || Number(v) <= 0 ? t('Enter an amount like 300.00') : Number(v) > max ? t('The demo allows up to {max}', { max: max.toLocaleString('en-US') }) : '');

const field = (id: string, label: string, unit: string, value: string, set: (v: string) => void, error: string) => html`
  <label class="field" for=${id}><span class="label">${label}</span>
    <div><input id=${id} inputmode="decimal" autocomplete="off" .value=${value} aria-invalid=${String(!!error)} aria-describedby=${`${id}-e`}
      @input=${(e: Event) => { set((e.target as HTMLInputElement).value.trim()); refresh(); }}><span>${unit}</span></div>
    <span class="body-s muted" id=${`${id}-e`}>${error}</span></label>`;

export function newOrder() {
  const params = new URLSearchParams(location.hash.split('?')[1]);
  let id = params.get('draft');
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
    id = crypto.randomUUID();
    params.set('draft', id);
    history.replaceState(history.state, '', `#/new?${params}`);
  }
  if (draft?.id !== id) draft = { id, rail: 0, usdc: '300.00', fiat: RAILS[0].defaultFiat, walletRole: 'buyer' };
  const R = RAILS[draft.rail];
  const bad = [problem(draft.usdc, 5000), problem(draft.fiat, 100000)];
  const pick = (r: Rail) => { draft.rail = r; draft.fiat = RAILS[r].defaultFiat; refresh(); };
  const preparing = !!job.busy && state.session?.stage !== 3;
  const ok = !bad.some(Boolean) && !pilot.on;
  return stage(html`
    <div><h1 class="display-l" tabindex="-1">${t('Open an order')}</h1></div>
    <div class="two panel" data-theme="dark">
      <form class="card" data-theme="light" @submit=${(e: Event) => { e.preventDefault(); if (ok) go(); }}>
        <fieldset ?disabled=${!!job.busy}><legend class="label">${t('Bank rail')}</legend>
          <div class="choices">${([0, 1] as Rail[]).map((r) => html`<label class="choice"><input type="radio" name="rail" value=${r} .checked=${draft.rail === r} @change=${() => pick(r)}>
            <b>${RAILS[r].code} · ${RAILS[r].short}</b><span class="body-s muted">${r ? t('Signed by the payer’s bank') : t('Signed by the receiving bank')}</span></label>`)}</div></fieldset>
        <fieldset ?disabled=${!!job.busy}><div class="fields">
          ${field('usdc', t('Seller locks'), 'USDC', draft.usdc, (v) => { draft.usdc = v; }, bad[0])}
          ${field('fiat', t('Buyer pays'), R.fiat, draft.fiat, (v) => { draft.fiat = v; }, bad[1])}</div></fieldset>
        ${wallet.address ? html`<fieldset ?disabled=${!!job.busy}><legend class="label">${t('Your wallet plays')}</legend>
          <div class="choices">${(['buyer', 'seller'] as const).map((w) => html`<label class="choice"><input type="radio" name="role" value=${w} .checked=${draft.walletRole === w}
            @change=${() => { draft.walletRole = w; refresh(); }}><b>${w === 'buyer' ? t('The buyer') : t('The seller')}</b><span class="body-s muted">${w === 'buyer' ? t('Pays by bank, gets the USDC') : t('Locks the USDC, gets the transfer')}</span></label>`)}</div></fieldset>` : ''}
        <div class="row">${button('primary', t('Open order'), go, { disabled: !ok || !!job.busy, id: 'open' })}</div>
        ${feedback()}
      </form>
      <div class="col">
        ${preparing ? html`<section><h2 class="title">${t('Setting up your demo, once')}</h2>${progress(SESSION_STEPS, state.session?.stage ?? 0, true)}</section>` : html`
        <section class="rules"><h2 class="title">${t('Rules of this order')}</h2>
          <dl><div><dt>${t('Buyer’s bond')}</dt><dd>${ok ? `${fromUnits(buyerBond(draft.usdc))} USDC` : '20%'}</dd></div>
            <div><dt>${t('Time to challenge')}</dt><dd>${WINDOW} s</dd></div><div><dt>${t('Time to prove')}</dt><dd>${REVEAL} s</dd></div></dl>
          <p class="muted body-s">${t('Short times for the demo. USDC, accounts and payments are test data.')}</p></section>`}
      </div>
    </div>`);
}

function go() {
  const d: Draft = { ...draft, usdc: fix(draft.usdc), fiat: fix(draft.fiat) };
  run(wallet.address ? t('Opening the order. Check your wallet for a signature') : t('Opening the order on testnet'), async () => {
    const o = await open(d);
    location.hash = `#/order/${o.id}`;
  });
}
const fix = (v: string) => Number(v).toFixed(2);
