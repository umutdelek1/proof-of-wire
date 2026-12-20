import { html, nothing } from 'lit-html';
import { ERROR_TEXT, EXPLORER, RAILS, deployment } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { ATTACKS, DEPOSITOR, LAUNCH_STEPS, attack, books, coverFor, deposit, launch, mintDeposit, payout, redeem, reserveAccount, type Books } from '../lab.ts';
import { refresh, state, type Lab } from '../store.ts';
import { amount, button, checks, clock, fromUnits, hash, icon, link, mask, money, pill, progress, receipt, stage } from '../ui.ts';
import { wallet } from '../wallet.ts';
import { recordedMint, txTable } from './shared.ts';
import { t, th } from '../i18n.ts';

const view: { rec?: Books | 'unavailable'; lab?: Books; dep: string; red: string } = { dep: '1500.00', red: '500.00' };
const C = deployment.contracts;

export async function enterMint() {
  if (!view.rec || view.rec === 'unavailable') {
    books(C.mint, C.wmxn_sac, deployment.accounts['pow-user'], C.usdc_sac).then((b) => { view.rec = b; }, () => { view.rec = 'unavailable'; }).finally(refresh);
  }
  await reload();
}
async function reload() {
  const l = state.lab;
  if (!l?.account) return;
  view.lab = await books(l.mint!, l.sac!, l.depositor, state.session!.usdc!).catch(() => view.lab);
  refresh();
}
/** Progress and errors appear beside the button that started them. */
let from: 'deposit' | 'cheat' | 'redeem' = 'deposit';
const start = (where: typeof from, ...a: Parameters<typeof run>) => { from = where; return run(...a); };
const then = (f: () => Promise<unknown>) => async () => { await f(); await reload(); };

const ledger = (b: Books) => {
  const c = (v: bigint) => fromUnits(v, 2), need = coverFor(b.open), used = b.bond ? Number((need * 100n) / b.bond) : 0;
  return html`<div class="figures">
      <div><span class="label">${t('Proven deposits')}</span>${amount(c(b.minted), 'MXN')}</div>
      <div><span class="label">${t('wMXN in circulation')}</span>${amount(fromUnits(b.held), 'wMXN')}<span class="body-s muted">${t('Read from the token contract')}</span></div>
      <div><span class="label">${t('Paid back out')}</span>${amount(c(b.paid_out), 'MXN')}</div>
    </div>
    <div class="col" style="gap: var(--space-2)"><div class="row between body-s"><span>${t('Open redemptions use {n}% of the bond', { n: used })}</span><span class="chip">${fromUnits(need)} / ${fromUnits(b.bond)} USDC</span></div>
      <div class="meter" role="meter" aria-label=${t('Bond in use')} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${used}><i style=${`width:${Math.min(100, used)}%`}></i></div></div>`;
};

const money2 = (id: string, label: string, unit: string, value: string, set: (v: string) => void) => html`<label class="field" for=${id}><span class="label">${label}</span>
  <div><input id=${id} inputmode="decimal" autocomplete="off" .value=${value} @input=${(e: Event) => { set((e.target as HTMLInputElement).value.trim()); refresh(); }}><span>${unit}</span></div></label>`;
const valid = (v: string, max: number) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= max;
const fix = (v: string) => Number(v).toFixed(2);

/** The first screen of a live mint: its books, the next deposit, and the bank's receipt beside them. */
function running(l: Lab) {
  const off = !!job.busy, d = l.deposit, reserve = reserveAccount(l);
  return html`<div class="bench panel" data-theme="dark"><div class="col">
      <section class="act"><div class="row between"><h2 class="act__title">${t('Your mint')}</h2><span class="row">${hash(l.mint!, t('contract'))}${link(`${EXPLORER}/contract/${l.mint}`, 'Stellar Expert')}</span></div>
        ${view.lab ? ledger(view.lab) : html`<p class="muted">${t('Reading the contract…')}</p>`}</section>
      <section class="act">
          <h2 class="act__title">${t('Deposit pesos, mint wMXN')}</h2>
          ${!d || d.minted ? html`
            <p>${th('To {account}, reference {ref}. No real money moves.', { account: html`<span class="chip">${mask(reserve)}</span>`, ref: html`<span class="chip">${l.reference}</span>` })}</p>
            ${money2('dep', t('Deposit'), 'MXN', view.dep, (v) => { view.dep = v; })}
            <div class="row">${button('primary', t('Deposit by SPEI'), () => start('deposit', t('The demo bank is signing'), () => deposit(fix(view.dep))), { disabled: off || !valid(view.dep, 100000) })}
              ${valid(view.dep, 100000) ? '' : html`<span class="body-s muted">${t('Up to 100,000.00 MXN, the contract’s daily cap')}</span>`}</div>`
          : html`<p>${t('The bank signed the receipt. The contract reads the amount from it.')}</p>
            <div class="row">${button('primary', t('Mint'), () => start('deposit', t('Checking the bank’s signature on testnet'), then(mintDeposit)), { disabled: off, icon: icon.seal() })}</div>`}
          ${from === 'deposit' ? feedback() : ''}
      </section>
    </div>
        ${d ? receipt({ issuer: RAILS[0].issuer, doc: RAILS[0].doc, code: 'MX', scheme: 'RS512', stamp: d.minted ? { tone: 'verified', text: t('Minted') } : undefined,
          fields: [[t('To'), `${mask(reserve)} ${t('(reserve)')}`], [t('From'), mask(DEPOSITOR)], [t('Amount'), `${money(d.amount)} MXN`], [t('Ref'), l.reference!], [t('Time'), clock(d.time)]] })
          : html`<p class="blank">${t('The deposit receipt appears here.')}</p>`}
  </div>`;
}

function below(l: Lab) {
  const off = !!job.busy, r = l.redemption, held = view.lab ? Number(view.lab.held) / 1e7 : 0;
  const tried = (title: string) => l.attempts.find((a) => a.label === title);
  return html`<div class="pair">
        <section class="col">
          <div><h2 class="heading">${t('Try to cheat the holders')}</h2><p class="muted">${t('You hold the admin key. See whether it helps.')}</p></div>
          ${from === 'cheat' ? feedback() : ''}
          <div>${(Object.keys(ATTACKS) as (keyof typeof ATTACKS)[]).map((k) => {
            const a = ATTACKS[k], last = tried(a.title), blocked = k === 'reuse' ? !l.lastMinted : false;
            return html`<div class="attack"><span><b>${t(a.title)}</b><br><span class="body-s muted">${blocked ? t('Mint once first, then try this') : t(a.text)}</span></span>
              ${button('secondary', t('Try it'), () => start('cheat', t('Trying: {what}', { what: t(a.title).toLowerCase() }), () => attack(k)), { disabled: off || blocked })}
              ${last ? checks([last.ok ? { text: t('The contract accepted it'), why: '', ok: true } : { text: t('Refused'), why: '', ok: false, error: last.name, plain: t(ERROR_TEXT[last.name ?? ''] ?? '') }]) : ''}</div>`;
          })}</div>
        </section>
        <section class="col">
          <h2 class="heading">${t('Redeem for pesos')}</h2>
          ${r && !r.paid ? html`<p>${t('{amount} wMXN burned. The issuer must prove it sent the pesos, or the holder is paid from the bond.', { amount: money(r.amount) })}</p>
            <div class="row">${button('secondary', t('Pay and prove'), () => start('redeem', t('Proving the payout on testnet'), then(payout)), { disabled: off })}</div>`
          : html`${r ? html`<p class="row">${pill('Paid')} ${t('{amount} MXN went back to {account}, proven on-chain.', { amount: money(r.amount), account: mask(DEPOSITOR) })}</p>` : html`<p>${t('The holder burns tokens and the issuer owes the pesos.')}</p>`}
            ${money2('red', t('Redeem'), 'wMXN', view.red, (v) => { view.red = v; })}
            <div class="row">${button('secondary', t('Redeem'), () => start('redeem', wallet.address === l.depositor ? t('Redeeming. Check your wallet for a signature') : t('Redeeming'), then(() => redeem(fix(view.red)))), { disabled: off || !valid(view.red, held) })}
              ${valid(view.red, held) ? '' : html`<span class="body-s muted">${held ? t('You hold {amount} wMXN', { amount: money(held.toFixed(2)) }) : t('Mint some wMXN first')}</span>`}</div>`}
          ${from === 'redeem' ? feedback() : ''}
        </section>
    </div>
    <section><h2 class="heading">${t('Your transactions')}</h2>${txTable([...l.txs].reverse(), t('Transactions of your mint'))}</section>`;
}

/** The mint our workflow launched, read live from its contract. */
const recordedBook = () => html`<div class="card" data-theme=${state.lab?.account ? nothing : 'light'}>
  <h2 class="title">${t('Our mint, live on testnet')}</h2>
  ${!view.rec ? html`<p class="muted">${t('Reading the contract…')}</p>` : view.rec === 'unavailable' ? html`<p class="muted">${t('Testnet is not answering right now.')}</p>` : ledger(view.rec)}
  <span class="row">${hash(C.mint, t('contract'))}${link(`${EXPLORER}/contract/${C.mint}`, 'Stellar Expert')}</span></div>`;

export function mintView() {
  const l = state.lab, launching = !l?.account;
  return html`${stage(html`
    <div><h1 class="display-l" tabindex="-1">${t('A peso stablecoin its admin key cannot print')}</h1>
      <p class="stage__lede">${t('wMXN is minted only against a bank-signed receipt of a deposit.')}</p></div>
    ${launching ? html`<div class="bench panel" data-theme="dark"><section class="act">
      <div><h2 class="act__title">${t('Become the issuer')}</h2><p>${t('Launch your own copy, keep its admin key, then try to cheat with it. Takes about a minute.')}</p></div>
      ${l || job.busy ? progress(LAUNCH_STEPS, l?.stage ?? 0, !!job.busy) : ''}
      <div class="row">${button('primary', l && !job.busy ? t('Continue the launch') : t('Launch a mint'), () => run(wallet.address ? t('Launching. Your wallet will ask for a few signatures') : t('Launching'), then(launch)), { disabled: !!job.busy })}</div>
      ${feedback()}</section>${recordedBook()}</div>` : running(l!)}`)}
    ${launching ? '' : below(l!)}
    <section><h2 class="heading">${t('Recorded on testnet')}</h2>
      <div class="col">${launching ? '' : recordedBook()}
        ${txTable(recordedMint, t('Recorded mint transactions'))}</div></section>`;
}
