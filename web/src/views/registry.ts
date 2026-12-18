// Who adds the bank's key? The registry of PoW Engine, read live: the one thing you have to trust.
import { html } from 'lit-html';
import { hex, now, registeredKey, registryConfig, type Registry } from '../chain.ts';
import { keyId } from '../bank.ts';
import { EXPLORER, deployment, roguePem } from '../config.ts';
import { m, t } from '../i18n.ts';
import { refresh } from '../store.ts';
import { link, pill, seal } from '../ui.ts';

const K = deployment.keys;
const KEYS = [
  { name: m('Mexico, SPEI receipt'), scheme: 'RS512', id: K.mx_demo_banxico.key_id }, { name: m('UK, Open Banking'), scheme: 'PS256', id: K.gb_demo_bank.key_id },
  { name: m('India, e-invoice'), scheme: 'RS256', id: K.in_irp.key_id }, { name: m('Saudi Arabia, e-invoice'), scheme: 'ES256K', id: K.sa_zatca.key_id },
  { name: m('P-256 bank message'), scheme: 'ES256', id: K.es256.key_id }, { name: m('The forger’s key in our demo'), scheme: 'RS512', id: '' },
];
type Row = { issuer: string; from: number } | null;
const s: { config?: Registry; rows?: Row[]; state: 'idle' | 'reading' | 'ready' | 'unavailable' } = { state: 'idle' };

export async function enterRegistry() {
  if (s.state === 'reading' || s.state === 'ready') return;
  s.state = 'reading';
  refresh();
  try {
    KEYS[5].id ||= hex(await keyId(roguePem, 0));
    const [config, ...keys] = await Promise.all([registryConfig(), ...KEYS.map((k) => registeredKey(k.id))]);
    Object.assign(s, { config, rows: keys.map((k) => (k ? { issuer: k.issuer, from: Number(k.active_from) } : null)), state: 'ready' });
  } catch (e) {
    console.error(e);
    s.state = 'unavailable';
  }
  refresh();
}

const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 16).replace('T', ' ');
const standing = (r: Row) => (!r ? pill('Not registered') : r.from > now() ? pill('Not active yet') : pill('Active'));
const role = (who: string, may: string, address: string) => html`<div><dt>${who}</dt><dd><b>${may}</b>${link(`${EXPLORER}/account/${address}`, `${address.slice(0, 4)}…${address.slice(-4)}`)}</dd></div>`;

export function registry() {
  const c = s.config, delay = Number(c?.key_delay ?? 0);
  return html`<section id="keys" class="registry">
    <div><h2 class="display-l">${t('Who adds the bank’s key?')}</h2>
      <p>${t('A signature proves nothing if anyone can register a key. This is the part you have to trust, so here it is, read from the contract just now.')}</p></div>
    ${s.state === 'unavailable' ? html`<p class="muted">${t('Testnet is not answering right now.')}</p>` : !c ? html`<p class="muted">${t('Reading the contract…')}</p>` : html`
      <dl class="roles">
        ${role(t('Admin'), t('Can add a key'), c.admin)}${role(t('Guardian'), t('Can revoke a key at once'), c.guardian)}
        <div><dt>${t('Waiting time for a new key')}</dt><dd><b>${t('{n} seconds', { n: delay })}</b>${delay ? '' : html`<span>${t('Zero only in this demo. With real banks it must be days, so the guardian can stop a false key.')}</span>`}</dd></div>
      </dl>
      <ul class="registered">${KEYS.map((k, i) => { const r = s.rows![i]; return html`<li data-known=${String(!!r)}>${seal(k.id)}
        <span><b>${t(k.name)}</b><code>${r ? r.issuer : `${k.id.slice(0, 8)}…`}</code></span>
        <span class="muted">${r ? t('since {time} UTC', { time: day(r.from) }) : t('The contract does not know it, so nothing it signs counts')}</span>${standing(r)}</li>`; })}</ul>`}
  </section>`;
}
