import { html } from 'lit-html';
import { ERROR_TEXT, EXPLORER, RAILS, deployment } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { ATTACKS, DEPOSITOR, LAUNCH_STEPS, RESERVE, attack, books, coverFor, deposit, launch, mintDeposit, payout, redeem, type Books } from '../lab.ts';
import { refresh, state, type Lab } from '../store.ts';
import { amount, button, checks, clock, fromUnits, hash, icon, link, mask, money, pill, progress, receipt, stage } from '../ui.ts';
import { wallet } from '../wallet.ts';
import { recordedMint, txTable } from './shared.ts';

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
      <div><span class="label">Proven deposits</span>${amount(c(b.minted), 'MXN')}</div>
      <div><span class="label">wMXN in circulation</span>${amount(fromUnits(b.held), 'wMXN')}<span class="body-s muted">Read from the token contract</span></div>
      <div><span class="label">Paid back out</span>${amount(c(b.paid_out), 'MXN')}</div>
    </div>
    <div class="col" style="gap: var(--space-2)"><div class="row between body-s"><span>Open redemptions use ${used}% of the bond</span><span class="chip">${fromUnits(need)} / ${fromUnits(b.bond)} USDC</span></div>
      <div class="meter" role="meter" aria-label="Bond in use" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${used}><i style=${`width:${Math.min(100, used)}%`}></i></div></div>`;
};

const money2 = (id: string, label: string, unit: string, value: string, set: (v: string) => void) => html`<label class="field" for=${id}><span class="label">${label}</span>
  <div><input id=${id} inputmode="decimal" autocomplete="off" .value=${value} @input=${(e: Event) => { set((e.target as HTMLInputElement).value.trim()); refresh(); }}><span>${unit}</span></div></label>`;
const valid = (v: string, max: number) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= max;
const fix = (v: string) => Number(v).toFixed(2);

/** The first screen of a live mint: its books, the next deposit, and the bank's receipt beside them. */
function running(l: Lab) {
  const off = !!job.busy, d = l.deposit;
  return html`<div class="bench"><div class="col">
      <section class="act"><div class="row between"><h2 class="act__title">Your mint</h2><span class="row">${hash(l.mint!, 'contract')}${link(`${EXPLORER}/contract/${l.mint}`, 'Stellar Expert')}</span></div>
        ${view.lab ? ledger(view.lab) : html`<p class="muted">Reading the contract…</p>`}</section>
      <section class="act">
          <h2 class="act__title">Deposit pesos, mint wMXN</h2>
          ${!d || d.minted ? html`
            <p>The depositor sends pesos to the reserve account <span class="chip">${mask(RESERVE)}</span> with the reference <span class="chip">${l.reference}</span>. No real money moves.</p>
            ${money2('dep', 'Deposit', 'MXN', view.dep, (v) => { view.dep = v; })}
            <div class="row">${button('primary', 'Deposit by SPEI', () => start('deposit', 'The demo bank is signing', () => deposit(fix(view.dep))), { disabled: off || !valid(view.dep, 100000) })}
              ${valid(view.dep, 100000) ? '' : html`<span class="body-s muted">Up to 100,000.00 MXN, the contract’s daily cap</span>`}</div>`
          : html`<p>The receiving bank has signed the receipt. The contract reads the amount from it; nobody types it in.</p>
            <div class="row">${button('primary', 'Mint', () => start('deposit', 'Checking the bank’s signature on testnet', then(mintDeposit)), { disabled: off, icon: icon.seal() })}</div>`}
          ${from === 'deposit' ? feedback() : ''}
      </section>
    </div>
        ${d ? receipt({ issuer: RAILS[0].issuer, doc: RAILS[0].doc, code: 'MX', scheme: 'RS512', stamp: d.minted ? { tone: 'verified', text: 'Minted' } : undefined,
          fields: [['To', `${mask(RESERVE)} (reserve)`], ['From', mask(DEPOSITOR)], ['Amount', `${money(d.amount)} MXN`], ['Ref', l.reference!], ['Time', clock(d.time)]] })
          : html`<p class="blank">The deposit receipt appears here.</p>`}
  </div>`;
}

function below(l: Lab) {
  const off = !!job.busy, r = l.redemption, held = view.lab ? Number(view.lab.held) / 1e7 : 0;
  const tried = (t: string) => l.attempts.find((a) => a.label === t);
  return html`<div class="pair">
        <section class="col">
          <div><h2 class="display-l">Try to cheat the holders</h2><p class="muted">You hold the admin key of this mint. See whether it helps.</p></div>
          ${from === 'cheat' ? feedback() : ''}
          <div>${(Object.keys(ATTACKS) as (keyof typeof ATTACKS)[]).map((k) => {
            const a = ATTACKS[k], t = tried(a.title), blocked = k === 'reuse' ? !l.lastMinted : false;
            return html`<div class="attack"><span><b>${a.title}</b><br><span class="body-s muted">${blocked ? 'Mint once first, then try this' : a.text}</span></span>
              ${button('secondary', 'Try it', () => start('cheat', `Trying: ${a.title.toLowerCase()}`, () => attack(k)), { disabled: off || blocked })}
              ${t ? checks([t.ok ? { text: 'The contract accepted it', why: '', ok: true } : { text: 'Refused', why: '', ok: false, error: t.name, plain: ERROR_TEXT[t.name ?? ''] }]) : ''}</div>`;
          })}</div>
        </section>
        <section class="col">
          <h2 class="display-l">Redeem for pesos</h2>
          ${r && !r.paid ? html`<p>${money(r.amount)} wMXN are burned. The issuer now sends the pesos and proves it with the bank-signed receipt. If it misses the deadline, the holder is paid from the bond.</p>
            <div class="row">${button('secondary', 'Pay and prove', () => start('redeem', 'Proving the payout on testnet', then(payout)), { disabled: off })}</div>`
          : html`${r ? html`<p class="row">${pill('Paid')} ${money(r.amount)} MXN went back to ${mask(DEPOSITOR)}, proven on-chain.</p>` : html`<p>The holder burns tokens and the issuer owes the pesos.</p>`}
            ${money2('red', 'Redeem', 'wMXN', view.red, (v) => { view.red = v; })}
            <div class="row">${button('secondary', 'Redeem', () => start('redeem', wallet.address === l.depositor ? 'Redeeming. Check your wallet for a signature' : 'Redeeming', then(() => redeem(fix(view.red)))), { disabled: off || !valid(view.red, held) })}
              ${valid(view.red, held) ? '' : html`<span class="body-s muted">${held ? `You hold ${money(held.toFixed(2))} wMXN` : 'Mint some wMXN first'}</span>`}</div>`}
          ${from === 'redeem' ? feedback() : ''}
        </section>
    </div>
    <section class="side"><div><h2 class="display-l">Your transactions</h2></div>${txTable([...l.txs].reverse(), 'Transactions of your mint')}</section>`;
}

/** The mint our workflow launched, read live from its contract. */
const recordedBook = () => html`<div class="card">
  <h2 class="title">A running mint, read from testnet</h2>
  ${!view.rec ? html`<p class="muted">Reading the contract…</p>` : view.rec === 'unavailable' ? html`<p class="muted">Testnet did not answer just now. Its transactions still open on Stellar Expert.</p>` : ledger(view.rec)}
  <span class="row">${hash(C.mint, 'contract')}${link(`${EXPLORER}/contract/${C.mint}`, 'Stellar Expert')}</span></div>`;

export function mintView() {
  const l = state.lab, launching = !l?.account;
  return html`${stage(html`
    <div><h1 class="display-l" tabindex="-1">A peso stablecoin its admin key cannot print</h1>
      <p class="stage__lede">wMXN is minted only against a bank-signed receipt of a deposit. The issuer’s admin key creates nothing.</p></div>
    ${launching ? html`<div class="bench"><section class="act">
      <div><h2 class="act__title">Become the issuer</h2><p>Launch your own copy of PoW Mint on testnet and keep its admin key in this browser. It takes about a minute. Then try to cheat with it:</p></div>
      <ul class="tries">${Object.values(ATTACKS).map((a) => html`<li>${a.title}</li>`)}</ul>
      ${l || job.busy ? progress(LAUNCH_STEPS, l?.stage ?? 0, !!job.busy) : ''}
      <div class="row">${button('primary', l && !job.busy ? 'Continue the launch' : 'Launch a mint', () => run(wallet.address ? 'Launching. Your wallet will ask for a few signatures' : 'Launching', then(launch)), { disabled: !!job.busy })}</div>
      ${feedback()}</section>${recordedBook()}</div>` : running(l!)}`)}
    ${launching ? '' : below(l!)}
    <section class="side"><div><h2 class="display-l">Recorded on testnet</h2>
      <p class="muted">The mint our deploy workflow launched. Its issuer account is locked, so only the contract can mint.</p></div>
      <div class="col">${launching ? '' : recordedBook()}
        ${txTable(recordedMint, 'Recorded mint transactions')}</div></section>`;
}
