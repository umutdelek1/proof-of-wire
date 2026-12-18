import { html, nothing } from 'lit-html';
import vectors from '../../../vectors/engine_vectors.txt?raw';
import { cep, sha256, signCep, signPs256, ukPayment, type UkAccount } from '../bank.ts';
import { NAMES, ContractError, buf, engine, fromHex, hex, now, simulate } from '../chain.ts';
import { EXPLORER, RAILS, bankKeys, deployment } from '../config.ts';
import type { Proof } from '../contracts/engine/index.ts';
import { feedback, job, run } from '../job.ts';
import { refresh } from '../store.ts';
import { build } from './build.ts';
import { registry } from './registry.ts';
import { KINDS } from './shared.ts';
import { button, checks, cpuText, hash, icon, link, pill, seal, stage } from '../ui.ts';
import { m, t } from '../i18n.ts';

type Doc = { signed: Uint8Array; sig: Uint8Array };
const vec = (name: string) => async (): Promise<Doc> => {
  const [, , , , sig, msg] = vectors.split('\n').map((l) => l.split(' ')).find((l) => l[0] === name)!;
  return { signed: fromHex(msg.trim()), sig: fromHex(sig) };
};
const rec = deployment.engine_showcase;
const DOCS: { id: keyof typeof KINDS; who: string; cpu: number; make: () => Promise<Doc> }[] = [
  { id: 'mx', who: m('CEP format, signed live by the demo key'), cpu: rec[0].cpu_instructions,
    make: async () => { const signed = cep({ time: now(), beneficiary: RAILS[0].seller, payer: RAILS[0].buyer, concepto: 'SHOWCASE', monto: '1.00' }); return { signed, sig: await signCep((await bankKeys()).mx, signed) }; } },
  { id: 'uk', who: m('UK bank format, signed live by the demo key'), cpu: rec[1].cpu_instructions,
    make: async () => { const signed = ukPayment({ time: now(), creditor: RAILS[1].seller.split(':') as UkAccount, debtor: RAILS[1].buyer.split(':') as UkAccount, amount: '1.00', reference: 'SHOWCASE' }); return { signed, sig: await signPs256((await bankKeys()).uk, signed) }; } },
  { id: 'in', who: m('Public NIC sandbox document'), cpu: rec[2].cpu_instructions, make: vec('in_irp') },
  { id: 'sa', who: m('ZATCA-style, synthetic key'), cpu: rec[3].cpu_instructions, make: vec('sa_zatca') },
  { id: 'p256', who: m('FAPI style, synthetic key'), cpu: rec[4].cpu_instructions, make: vec('es256') },
];
type Result = { ok: boolean; cpu?: number; name?: string; print?: string; before?: string };
const results: Record<string, { good?: Result; bad?: Result }> = {};

async function verify(d: (typeof DOCS)[number], flip: boolean) {
  const { signed, sig } = await d.make();
  const doc = new Uint8Array(signed);
  if (flip) doc[doc.length >> 1] ^= 1;
  let r: Result;
  try {
    const { value, cpu } = await simulate<Proof>((o) => engine().verify({ key_id: fromHex(KINDS[d.id].id), signed: buf(doc), sig: buf(sig) }, o), NAMES.engine);
    r = { ok: !!value.issuer, cpu };
  } catch (e) {
    // P-256 is checked by the Stellar host itself, which stops the call instead of returning an error code.
    if (e instanceof ContractError) r = { ok: false, name: e.contractName };
    else if (/Error\(Crypto/.test(String((e as Error).message))) r = { ok: false, name: 'Crypto, InvalidInput' };
    else throw e;
  }
  r.print = hex(await sha256(doc));
  r.before = hex(await sha256(new Uint8Array(signed)));
  results[d.id] = { ...results[d.id], [flip ? 'bad' : 'good']: r };
  refresh();
}

/** The row whose check is running; empty for all five. Progress shows there. */
let at = '';
export function engineView() {
  const max = Math.max(...DOCS.map((d) => d.cpu)), off = !!job.busy;
  return html`${stage(html`
    <div><h1 class="display-l" tabindex="-1">${t('One engine, five kinds of signature')}</h1>
      <p class="stage__lede">${t('Did a registered issuer sign these exact bytes? Each check runs on testnet, free.')}</p></div>
    <div class="row">${button('primary', t('Verify all five'), () => { at = ''; void run(t('Verifying on testnet'), async () => { for (const d of DOCS) await verify(d, false); }); }, { disabled: off, icon: icon.seal() })}
      ${hash(deployment.contracts.engine, t('contract'))}${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, 'Stellar Expert')}</div>
    ${at ? '' : feedback()}
    <section class="schemes">${DOCS.map((d) => {
      const k = KINDS[d.id], r = results[d.id], cpu = r?.good?.cpu ?? d.cpu;
      return html`<div class="scheme" id=${`scheme-${d.id}`} data-ok=${r?.good ? String(r.good.ok) : nothing}>
        <div class="scheme__what">${seal(k.id)}<span><b class="scheme__name">${t(k.place)}</b><br>${t(k.doc)} <code>${k.scheme}</code><span class="body-s muted">${t(d.who)}</span></span></div>
        <div><span class="row between body-s"><span class="muted">${r?.good?.cpu ? t('CPU, just measured') : t('CPU, recorded')}</span><span class="chip">${cpuText(cpu)}</span></span>
          <div class="meter" aria-hidden="true"><i style=${`width:${(cpu / max) * 100}%`}></i></div></div>
        <div class="verdict">${r?.good ? pill(r.good.ok ? 'Verified' : 'Refused') : pill('Not run')}
          ${button('ghost', t('Flip one bit'), () => { at = d.id; void run(t('Verifying the altered document'), () => verify(d, true)); }, { disabled: off })}</div>
        ${at === d.id ? html`<div class="full">${feedback()}</div>` : ''}
        ${r?.bad ? html`<div class="full flip">${checks([r.bad.ok ? { text: t('The altered document passed'), why: '', ok: true } : { text: t('Altered document refused'), why: '', ok: false, error: r.bad.name, plain: t('One changed bit breaks the signature') }])}
          <div class="flip__prints"><span>${seal(r.bad.before!)}${t('signed')}</span><span>${seal(r.bad.print!)}${t('one bit later')}</span></div></div>` : ''}
      </div>`;
    })}</section>`)}
    ${registry()}${build()}`;
}
