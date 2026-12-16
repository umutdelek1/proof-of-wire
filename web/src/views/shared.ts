import { html, nothing } from 'lit-html';
import { isWallet } from '../chain.ts';
import { deployment } from '../config.ts';
import type { TxRecord } from '../store.ts';
import { cpuText, txLink } from '../ui.ts';
import type { Rail } from '../config.ts';

export const signer = (who: string, address: string) => isWallet(address)
  ? html`${who}, signing in your wallet <span class="mono-s">${address.slice(0, 4)}…${address.slice(-4)}</span>`
  : html`${who}, a demo account <span class="mono-s">${address.slice(0, 4)}…${address.slice(-4)}</span>`;

type AnyTx = TxRecord & { error?: string };
export const txTable = (rows: AnyTx[], caption: string) => html`<div class="scroll"><table>
  <caption class="skip">${caption}</caption>
  <thead><tr><th>Call</th><th>Transaction</th><th class="num">CPU</th></tr></thead>
  <tbody>${rows.map((r) => html`<tr><td><code>${r.fn}</code></td>
    <td>${r.error ? html`Refused <code>${r.error}</code>` : r.hash ? txLink(r.hash) : nothing}</td><td class="num">${cpuText(r.cpu)}</td></tr>`)}</tbody></table></div>`;

type RawStep = { fn: string; ok: boolean; cpu_instructions?: number | null; tx?: string; error_name?: string | null; contract_error?: number | null };
type RawFlow = { name: string; steps: RawStep[]; order_id?: number; reference?: string; final_status?: string };
const flows = deployment.flows as unknown as RawFlow[];
const rows = (f: RawFlow): AnyTx[] => f.steps.map((s) => ({ fn: s.fn, hash: s.tx ?? '', cpu: s.cpu_instructions ?? undefined, error: s.ok ? undefined : s.error_name ?? 'Error' }));

/** The four escrow orders recorded by deploy/run.mjs; amounts and accounts are the constants in that script. */
export const recorded = flows.filter((f) => f.order_id).map((f) => {
  const rail: Rail = /UK/.test(f.name) ? 1 : 0;
  const bad = f.steps.find((s) => !s.ok);
  const disputed = f.steps.some((s) => s.fn === 'challenge');
  return {
    id: String(f.order_id), reference: f.reference ?? '', rail, usdc: '300.00', fiat: rail ? '250.00' : '1500.00', status: f.final_status ?? '', disputed,
    verdict: !disputed ? undefined : bad ? { ok: false, code: bad.contract_error ?? undefined, name: bad.error_name ?? undefined } : { ok: true },
    title: !disputed ? 'Nobody disputed; the receipt stayed private' : bad ? 'Disputed with a forged receipt' : 'Disputed, then proven with the signed receipt',
    txs: rows(f),
  };
});
export const recordedMint = rows(flows.find((f) => f.name.startsWith('Mint'))!);
