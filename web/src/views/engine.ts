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
import { button, checks, cpuText, hash, icon, link, pill, seal, stage } from '../ui.ts';
import { m, t } from '../i18n.ts';

type Doc = { signed: Uint8Array; sig: Uint8Array };
const vec = (name: string) => async (): Promise<Doc> => {
  const [, , , , sig, msg] = vectors.split('\n').map((l) => l.split(' ')).find((l) => l[0] === name)!;
  return { signed: fromHex(msg.trim()), sig: fromHex(sig) };
};
const K = deployment.keys, rec = deployment.engine_showcase;
const DOCS: { id: string; code: string; title: string; who: string; scheme: string; key: string; cpu: number; make: () => Promise<Doc> }[] = [
  { id: 'mx', code: 'MX', title: m('SPEI receipt'), who: m('CEP format, signed live by the demo key'), scheme: 'RS512', key: K.mx_demo_banxico.key_id, cpu: rec[0].cpu_instructions,
    make: async () => { const signed = cep({ time: now(), beneficiary: RAILS[0].seller, payer: RAILS[0].buyer, concepto: 'SHOWCASE', monto: '1.00' }); return { signed, sig: await signCep((await bankKeys()).mx, signed) }; } },
  { id: 'uk', code: 'UK', title: m('Open Banking payment'), who: m('UK bank format, signed live by the demo key'), scheme: 'PS256', key: K.gb_demo_bank.key_id, cpu: rec[1].cpu_instructions,
    make: async () => { const signed = ukPayment({ time: now(), creditor: RAILS[1].seller.split(':') as UkAccount, debtor: RAILS[1].buyer.split(':') as UkAccount, amount: '1.00', reference: 'SHOWCASE' }); return { signed, sig: await signPs256((await bankKeys()).uk, signed) }; } },
  { id: 'in', code: 'IN', title: m('E-invoice'), who: m('Public NIC sandbox document'), scheme: 'RS256', key: K.in_irp.key_id, cpu: rec[2].cpu_instructions, make: vec('in_irp') },
  { id: 'sa', code: 'SA', title: m('E-invoice stamp'), who: m('ZATCA-style, synthetic key'), scheme: 'ES256K', key: K.sa_zatca.key_id, cpu: rec[3].cpu_instructions, make: vec('sa_zatca') },
  { id: 'p256', code: 'JWS', title: m('P-256 bank message'), who: m('FAPI style, synthetic key'), scheme: 'ES256', key: K.es256.key_id, cpu: rec[4].cpu_instructions, make: vec('es256') },
];
type Result = { ok: boolean; cpu?: number; name?: string; print?: string; before?: string };
const results: Record<string, { good?: Result; bad?: Result }> = {};

async function verify(d: (typeof DOCS)[number], flip: boolean) {
  const { signed, sig } = await d.make();
  const doc = new Uint8Array(signed);
  if (flip) doc[doc.length >> 1] ^= 1;
  let r: Result;
  try {
    const { value, cpu } = await simulate<Proof>((o) => engine().verify({ key_id: fromHex(d.key), signed: buf(doc), sig: buf(sig) }, o), NAMES.engine);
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
    <div class="panel keys" data-theme="dark">
      <ul>${DOCS.map((d) => { const g = results[d.id]?.good; return html`<li data-ok=${g ? String(g.ok) : nothing}>${seal(d.key)}<b>${d.scheme}</b><span>${t(d.title)}</span></li>`; })}</ul>
      <div class="row">${button('primary', t('Verify all five'), () => { at = ''; void run(t('Verifying on testnet'), async () => { for (const d of DOCS) await verify(d, false); }); }, { disabled: off, icon: icon.seal() })}
      ${hash(deployment.contracts.engine, t('contract'))}${link(`${EXPLORER}/contract/${deployment.contracts.engine}`, 'Stellar Expert')}</div>
      ${at ? '' : feedback()}
    </div>`)}
    <section class="schemes">${DOCS.map((d) => {
      const r = results[d.id], cpu = r?.good?.cpu ?? d.cpu;
      return html`<div class="scheme" id=${`scheme-${d.id}`}>
        <div class="scheme__what"><b class="scheme__name">${d.scheme}</b><span><b>${t(d.title)}</b><br><span class="muted">${t(d.who)}</span></span></div>
        <div><span class="row between body-s"><span class="muted">${r?.good?.cpu ? t('CPU, just measured') : t('CPU, recorded')}</span><span class="chip">${cpuText(cpu)}</span></span>
          <div class="meter" aria-hidden="true"><i style=${`width:${(cpu / max) * 100}%`}></i></div></div>
        <div class="verdict">${r?.good ? pill(r.good.ok ? 'Verified' : 'Refused') : pill('Not run')}
          ${button('ghost', t('Flip one bit'), () => { at = d.id; void run(t('Verifying the altered document'), () => verify(d, true)); }, { disabled: off })}</div>
        ${at === d.id ? html`<div class="full">${feedback()}</div>` : ''}
        ${r?.bad ? html`<div class="full flip">${checks([r.bad.ok ? { text: t('The altered document passed'), why: '', ok: true } : { text: t('Altered document refused'), why: '', ok: false, error: r.bad.name, plain: t('One changed bit breaks the signature') }])}
          <div class="flip__prints"><span>${seal(r.bad.before!)}${t('signed')}</span><span>${seal(r.bad.print!)}${t('one bit later')}</span></div></div>` : ''}
      </div>`;
    })}</section>
    ${registry()}${build()}`;
}
