import { html, type TemplateResult } from 'lit-html';
import { isWallet, now } from '../chain.ts';
import { dismiss, line, pilot, stop, total } from '../pilot.ts';
import { RAILS } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { SCENARIOS, askAccount, buyerBond, challenge, challengeBond, checklist, claim, confirm, fields, finalize, pay, prove, stamp, take, terminal } from '../orders.ts';
import { WINDOW } from '../config.ts';
import { refresh, state, type Order, type Scenario } from '../store.ts';
import { amounts, button, checks, clock, countdown, fromUnits, icon, mask, money, notice, pill, rail, receipt, stage, timeline, type Step } from '../ui.ts';
import { signer, txTable } from './shared.ts';

let scenario: Scenario = 'exact';

/** Open, Taken, Paid, Claimed, (Challenged, Proven), Released or Refunded. */
export function steps(o: Order, brief = false): Step[] {
  const c = o.chain, over = terminal(o), refunded = c.status === 'Refunded', proven = o.verdicts.some((v) => v.ok);
  const names = ['Open', 'Taken', 'Paid', 'Claimed', ...(c.challenged ? ['Challenged', ...(refunded ? [] : ['Proven'])] : []), refunded ? 'Refunded' : 'Released'];
  // How many steps have happened, then the one being waited for.
  const at = over ? names.length : ({ Open: 1, Taken: o.payment ? 3 : 2, Claimed: 4, Challenged: proven ? 6 : 5 } as Record<string, number>)[c.status];
  const note = (i: number) => {
    if (brief || over || i !== at) return undefined;
    if (c.status === 'Claimed') return `window ends ${clock(c.claimed_at + WINDOW)}`;
    if (c.status === 'Challenged') return `reveal by ${clock(c.reveal_by)}`;
    return `by ${clock(c.deadline)}`;
  };
  return names.map((name, i) => ({ name, state: i < at ? 'done' as const : i === at ? 'now' as const : undefined, note: note(i) }));
}

type Panel = { title: string; who?: TemplateResult; text: TemplateResult | string; extra?: TemplateResult | string; actions?: TemplateResult };
const busyText = (who: string, text: string) => (isWallet(who) ? `${text}. Check your wallet for a signature` : text);

function panel(o: Order): Panel {
  const c = o.chain, R = RAILS[o.rail], t = now(), off = !!job.busy || pilot.on;
  const usdc = `${money(o.usdc)} USDC`, bondB = `${fromUnits(buyerBond(o.usdc))} USDC`, bondS = `${fromUnits(challengeBond(o.usdc))} USDC`;
  const buyer = signer('The buyer', o.buyer), seller = signer('The seller', o.seller);

  if (c.status === 'Open') return {
    title: 'The buyer takes the order', who: buyer, text: `${usdc} are locked in the contract. The buyer posts a ${bondB} bond and promises to pay from their own account.`,
    actions: button('primary', 'Take order', () => run(busyText(o.buyer, 'Taking the order'), () => take(o)), { disabled: off }),
  };
  if (c.status === 'Taken' && !o.payment) {
    const list = (Object.keys(SCENARIOS) as Scenario[]).filter((s) => SCENARIOS[s].rails.includes(o.rail));
    if (!list.includes(scenario)) scenario = 'exact';
    return {
      title: `The buyer pays by ${R.short}`, who: html`The demo bank, which signs a record of whatever really happens`, text: html`The transfer must carry the reference <span class="chip">${o.reference}</span>: it names this order in this contract only. Choose what the buyer does. No real money moves.`,
      extra: html`${askedBox(o, off)}<fieldset ?disabled=${off}><legend class="label">What the buyer does</legend><div class="choices">${list.map((s) => html`
        <label class="choice"><input type="radio" name="scenario" value=${s} .checked=${scenario === s} @change=${() => { scenario = s; refresh(); }}>
          <b>${SCENARIOS[s].title}</b><span class="body-s muted">${SCENARIOS[s].text}</span></label>`)}</div></fieldset>`,
      actions: button('primary', `Pay by ${R.short}`, () => run('The demo bank is signing', () => pay(o, scenario)), { disabled: off }),
    };
  }
  if (c.status === 'Taken') return {
    title: 'The buyer claims the USDC', who: buyer, text: `The bank signed the payment. Claiming publishes only its hash. The seller then has ${WINDOW} seconds to challenge, so be ready.`,
    actions: button('primary', 'Claim', () => run(busyText(o.buyer, 'Publishing the hash'), () => claim(o)), { disabled: off }),
  };
  if (c.status === 'Claimed') {
    const left = c.claimed_at + WINDOW - t;
    if (left < 0) return {
      title: 'Nobody challenged', who: html`Anyone can call this`, text: 'The window closed without a dispute, so the contract releases the USDC. The bank document was never shown.',
      actions: button('primary', 'Release', () => run('Releasing', () => finalize(o)), { disabled: off }),
    };
    const fine = o.payment?.scenario === 'exact';
    const yes = () => run(busyText(o.seller, 'Confirming'), () => confirm(o)), no = () => run(busyText(o.seller, 'Challenging'), () => challenge(o));
    return {
      title: 'The seller checks their bank', who: seller,
      text: fine ? `The money arrived with the reference ${o.reference}. Confirm to release now, or challenge anyway with a ${bondS} bond to see the contract check the bank’s signature.`
        : `The money did not arrive as agreed. Challenge with a ${bondS} bond, and the buyer has to show the signed document.`,
      extra: notice('pending', html`Challenge window closes in <span class="chip">${countdown(left)}</span>`),
      actions: html`${button(fine ? 'primary' : 'secondary', 'Confirm payment', yes, { disabled: off })}${button(fine ? 'secondary' : 'primary', 'Challenge', no, { disabled: off })}`,
    };
  }
  if (c.status === 'Challenged') {
    const left = c.reveal_by - t, failed = o.verdicts.find((v) => !v.ok && !v.forged);
    if (left < 0) return {
      title: 'No valid proof in time', who: html`Anyone can call this`, text: `The contract returns the ${usdc} to the seller, plus the buyer’s ${bondB} bond.`,
      actions: button('primary', 'Refund the seller', () => run('Refunding', () => finalize(o)), { disabled: off }),
    };
    const chip = notice('pending', html`The buyer must prove within <span class="chip">${countdown(left)}</span>`);
    if (failed) return {
      title: 'The contract refused the document', who: html`Nothing was sent: testnet refused the call in simulation`, extra: chip,
      text: 'The bank’s signature is real, but it signed the wrong facts. When the time runs out, the seller gets everything back.',
    };
    return {
      title: 'The buyer proves the payment', who: buyer, extra: chip,
      text: o.verdicts.length ? 'The forged signature was refused in simulation, so nothing was sent. Now show the one the bank made.' : `The seller says the money never came. Show the document the bank signed, or first try one signed with a fake bank key.`,
      actions: html`${button('primary', 'Prove payment', () => run(busyText(o.buyer, 'Checking the bank’s signature on testnet'), () => prove(o, false)), { disabled: off, icon: icon.seal() })}
        ${o.verdicts.length ? '' : button('secondary', 'Try a forged signature', () => run('Trying the forged signature', () => prove(o, true)), { disabled: off })}`,
    };
  }
  const again = html`<a class="pow-btn pow-btn--primary as-button" href="#/new">Open another order</a>`;
  if (c.status === 'Released') return {
    title: 'Released to the buyer', actions: again,
    text: o.verdicts.some((v) => v.ok) ? `The contract verified the bank’s signature and paid the buyer ${usdc}, their bond, and the seller’s ${bondS} challenge bond.`
      : `The buyer got ${usdc} and their bond back. The bank document never went on-chain.`,
  };
  return { title: 'Refunded to the seller', actions: again, text: `No valid bank document was shown in time. The seller got ${usdc} back plus the buyer’s ${bondB} bond.` };
}

/** Before paying: does this order really pay out for the account the seller gave? */
function askedBox(o: Order, off: boolean) {
  const a = o.asked, R = RAILS[o.rail], other = a && a.account !== R.seller;
  if (!a) return '';
  return html`<div class="asked">
    ${checks([a.ok ? { text: `Pay to ${mask(a.account)}. The contract confirms this is the account it will accept.`, why: 'pays_to', ok: true }
      : { text: `Do not pay to ${mask(a.account)}`, why: '', ok: false, error: 'pays_to: false', plain: 'A real receipt for this account would prove nothing here' }])}
    ${button('ghost', other ? 'Ask about the seller’s account' : 'Ask about a different account', () => run('Asking the contract', () => askAccount(o, other ? R.seller : R.third)), { disabled: off })}</div>`;
}

const band = (o: Order) => (pilot.id !== o.id ? '' : html`<div class="band" role="status">
  <span class="chip">${pilot.at + 1} of ${total}</span><p>${line()}</p>
  ${pilot.on ? button('secondary', 'Take over', stop) : button('secondary', 'Close', dismiss)}</div>`);

export function order(id: string) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return stage(html`<h1 class="display-l" tabindex="-1">Order not found</h1><p>Orders are kept in the browser that opened them.</p><p><a class="open" href="#/">All orders</a></p>`);
  const R = RAILS[o.rail], p = panel(o), last = o.verdicts.at(-1);
  return html`
    ${stage(html`
      ${band(o)}
      <div class="row between"><div><a class="open" href="#/">All orders</a><h1 class="display-l" tabindex="-1">Order ${o.id}</h1></div>${pill(o.chain.status)}</div>
      <div class="deal">${amounts(o.usdc, o.fiat, R.fiat)}${rail(o.rail)}</div>
      ${timeline(steps(o))}
      <div class="bench">
        <div class="col">
          <section class="act" aria-live="polite">
            <div><h2 class="act__title">${p.title}</h2>${p.who ? html`<p class="body-s muted">${p.who}</p>` : ''}</div>
            <p>${p.text}</p>${p.extra ?? ''}
            ${p.actions ? html`<div class="row">${p.actions}</div>` : ''}
            ${feedback()}
          </section>
          ${last && o.payment ? html`<div class="tick" id="checks">${[o.verdicts.length].map(() => checks(checklist(o.rail, o.payment!, last)))}</div>` : ''}
        </div>
        ${o.payment ? receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, docHash: o.payment.hash, fields: last ? fields(o.rail, o.payment) : undefined, stamp: stamp(last) })
          : html`<p class="blank">The bank’s receipt appears here once the buyer pays.</p>`}
      </div>`, o.payment?.hash)}
    <section class="side"><div><h2 class="display-l">On testnet</h2><p class="muted">Every step is a transaction. Open any of them on Stellar Expert.</p></div>${txTable(o.txs, 'Transactions of this order')}</section>`;
}
