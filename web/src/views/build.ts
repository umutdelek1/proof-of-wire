// For other builders: the smallest contract that accepts a bank's signature. The code shown is read
// from examples/bank-approval, whose tests run in ci, so it cannot drift from what works.
import { html } from 'lit-html';
import source from '../../../examples/bank-approval/src/lib.rs?raw';
import { REPO, deployment } from '../config.ts';
import { t } from '../i18n.ts';
import { refresh } from '../store.ts';
import { button, hash, link } from '../ui.ts';

const code = source.split('// --- shown on the site: start\n')[1].split('\n// --- shown on the site: end')[0];
/** What the button copies: the whole contract, so that it compiles as pasted. */
const whole = source.replace(/\/\/ --- shown on the site: .*\n/g, '').split('\n#[cfg(test)]')[0];
let copied = false;
async function copy() {
  await navigator.clipboard?.writeText(whole).catch(() => {});
  copied = true; refresh();
  setTimeout(() => { copied = false; refresh(); }, 2000);
}
const row = (l: string) => {
  const kind = /^\s*\/\//.test(l) ? 'note' : /\.consume\(/.test(l) ? 'call' : '';
  return html`<span data-kind=${kind}>${l || ' '}\n</span>`;
};

export const build = () => html`<section id="build" class="bleed night build" data-theme="dark">
  <div><h2 class="display-l">${t('Use it in your own contract')}</h2>
    <p>${t('Any Soroban contract can take a bank’s signature as an approval. One call to the engine, and each document counts once.')}</p>
    <p class="muted">${t('The engine tells you who signed. Your contract still has to read the account, the amount and the reference in the document.')}</p>
    <div class="row">${button('primary', copied ? t('Copied') : t('Copy the code'), () => void copy())}${link(`${REPO}/tree/main/examples/bank-approval`, t('Full example with tests'))}</div>
    <p>${t('It already decides escrows on Trustless Work’s own contract.')} ${link(`${REPO}/tree/main/adapters/trustless-work`, t('See the adapter'))}</p>
    <p>${hash(deployment.contracts.engine, t('engine'))}</p></div>
  <pre tabindex="0" aria-label=${t('Example contract')}><code>${code.split('\n').map(row)}</code></pre>
</section>`;
