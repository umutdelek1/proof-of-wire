import { html, nothing } from 'lit-html';
import { isWallet } from '../chain.ts';
import { deployment } from '../config.ts';
import type { TxRecord } from '../store.ts';
import { cpuText, txLink } from '../ui.ts';
import type { Rail } from '../config.ts';
import { m, t } from '../i18n.ts';

export const signer = (who: string, address: string) => isWallet(address)
  ? html`${who}, ${t('signing in your wallet')} <span class="mono-s">${address.slice(0, 4)}…${address.slice(-4)}</span>`
  : html`${who}, ${t('a demo account')} <span class="mono-s">${address.slice(0, 4)}…${address.slice(-4)}</span>`;

/** What each key on testnet signs, named by where it is used. */
export const KINDS = {
  mx: { place: m('Mexico'), doc: m('SPEI receipt'), scheme: 'RS512', id: deployment.keys.mx_demo_banxico.key_id },
  uk: { place: m('UK'), doc: m('Open Banking payment'), scheme: 'PS256', id: deployment.keys.gb_demo_bank.key_id },
  in: { place: m('India'), doc: m('E-invoice'), scheme: 'RS256', id: deployment.keys.in_irp.key_id },
  sa: { place: m('Saudi Arabia'), doc: m('E-invoice stamp'), scheme: 'ES256K', id: deployment.keys.sa_zatca.key_id },
  p256: { place: m('Bank APIs'), doc: m('P-256 bank message'), scheme: 'ES256', id: deployment.keys.es256.key_id },
} as const;

type AnyTx = TxRecord & { error?: string };
export const txTable = (rows: AnyTx[], caption: string) => html`<div class="scroll"><table>
  <caption class="skip">${caption}</caption>
  <thead><tr><th>${t('Call')}</th><th>${t('Transaction')}</th><th class="num">CPU</th></tr></thead>
  <tbody>${rows.map((r) => html`<tr><td><code>${r.fn}</code></td>
    <td>${r.error ? html`${t('Refused')} <code>${r.error}</code>` : r.inferred ? t('Verified') : r.hash ? txLink(r.hash) : nothing}</td><td class="num">${cpuText(r.cpu)}</td></tr>`)}</tbody></table></div>`;

type RawStep = { fn: string; ok: boolean; cpu_instructions?: number | null; tx?: string; error_name?: string | null; contract_error?: number | null };
type RawFlow = { name: string; steps: RawStep[]; order_id?: number; reference?: string; final_status?: string };
const flows = deployment.flows as unknown as RawFlow[];
const rows = (f: RawFlow): AnyTx[] => f.steps.map((s) => ({ fn: s.fn, hash: s.tx ?? '', cpu: s.cpu_instructions ?? undefined, error: s.ok ? undefined : s.error_name ?? 'Error' }));

/** The four escrow orders recorded by deploy/run.mjs; amounts and accounts are the constants in that script. */
export const recorded = flows.filter((f) => f.order_id).map((f) => {
  const rail: Rail = /UK/.test(f.name) ? 1 : 0;
  const bad = f.steps.find((s) => !s.ok);
  const disputed = f.steps.some((s) => s.fn === 'challenge');
  const settlement = f.steps.findLast((s) => s.ok && ['prove', 'confirm', 'finalize', 'refund'].includes(s.fn));
  return {
    id: String(f.order_id), reference: f.reference ?? '', rail, usdc: '300.00', fiat: rail ? '250.00' : '1500.00', status: f.final_status ?? '', disputed,
    verdict: !disputed ? undefined : bad ? { ok: false, code: bad.contract_error ?? undefined, name: bad.error_name ?? undefined } : { ok: true },
    title: !disputed ? m('Not disputed') : bad ? m('Disputed, forged receipt') : m('Disputed, proven'),
    txs: rows(f),
    settlementTx: settlement?.tx,
  };
});
export const recordedMint = rows(flows.find((f) => f.name.startsWith('Mint'))!);
