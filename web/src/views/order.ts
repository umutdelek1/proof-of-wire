import { html, type TemplateResult } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { isWallet, now } from '../chain.ts';
import { isTransactionHash } from '../delivery.ts';
import { dismiss, line, pilot, stop, total } from '../pilot.ts';
import { EXPLORER, KNOWN_USDC, RAILS, WINDOW, deployment } from '../config.ts';
import { feedback, job, run } from '../job.ts';
import { SCENARIOS, askAccount, buyerBond, challenge, challengeBond, checklist, claim, confirm, finalize, pay, prove, stamp, take, terminal } from '../orders.ts';
import { issuerTrustWarning } from '../safety.ts';
import { refresh, state, type Order, type Scenario } from '../store.ts';
import { amounts, button, checks, clock, countdown, fromUnits, icon, link, mask, money, notice, pill, rail, receipt, reveal, stage, timeline, track, type Step } from '../ui.ts';
import { lookedOrder, publicReceiptHref, shareLink } from './look.ts';
import { signer, txTable } from './shared.ts';
import { t, th } from '../i18n.ts';

let scenario: Scenario = 'exact';

/** Open, Taken, Paid, Claimed, (Challenged, Proven), Released or Refunded. */
export function steps(o: Order, brief = false): Step[] {
  const c = o.chain, over = terminal(o), refunded = c.status === 'Refunded', proven = o.verdicts.some((v) => v.ok);
  const names = ['Open', 'Taken', 'Paid', 'Claimed', ...(c.challenged ? ['Challenged', ...(!over || proven ? ['Proven'] : [])] : []), refunded ? 'Refunded' : 'Released'];
  // How many steps have happened, then the one being waited for.
  const at = over ? names.length : ({ Open: 1, Taken: o.payment ? 3 : 2, Claimed: 4, Challenged: proven ? 6 : 5 } as Record<string, number>)[c.status];
  const note = (i: number) => {
    if (brief || over || i !== at) return undefined;
    if (c.status === 'Claimed') return t('window ends {time}', { time: clock(c.claimed_at + WINDOW) });
    if (c.status === 'Challenged') return t('reveal by {time}', { time: clock(c.reveal_by) });
    return t('by {time}', { time: clock(c.deadline) });
  };
  return names.map((name, i) => ({ name: t(name), state: i < at ? 'done' as const : i === at ? 'now' as const : undefined, note: note(i) }));
}

/** The verdict is on the receipt, so show the receipt. */
const tryProof = async (o: Order, forged: boolean) => { await prove(o, forged); reveal('.pow-receipt'); };

type Panel = { title: string; who?: TemplateResult; text: TemplateResult | string; extra?: TemplateResult | string; actions?: TemplateResult };
const busyText = (who: string, text: string) => (isWallet(who) ? `${text}. ${t('Check your wallet for a signature')}` : text);

function panel(o: Order): Panel {
  const c = o.chain, R = RAILS[o.rail], time = now(), off = !!job.busy || pilot.on;
  const usdc = `${money(o.usdc)} USDC`, bondB = `${fromUnits(buyerBond(o.usdc))} USDC`, bondS = `${fromUnits(challengeBond(o.usdc))} USDC`;
  const buyer = signer(t('The buyer'), o.buyer), seller = signer(t('The seller'), o.seller);

  if (c.status === 'Open') return {
    title: t('The buyer takes the order'), who: buyer, text: t('{usdc} are locked. The buyer posts a {bond} bond.', { usdc, bond: bondB }),
    actions: button('primary', t('Take order'), () => run(busyText(o.buyer, t('Taking the order')), () => take(o)), { disabled: off }),
  };
  if (c.status === 'Taken' && !o.payment) {
    const list = (Object.keys(SCENARIOS) as Scenario[]).filter((s) => SCENARIOS[s].rails.includes(o.rail));
    if (!list.includes(scenario)) scenario = 'exact';
    return {
      title: t('The buyer pays by {rail}', { rail: R.short }), text: html`${th('Reference {ref}. No real money moves.', { ref: html`<span class="chip">${o.reference}</span>` })}`,
      extra: html`${askedBox(o, off)}<fieldset ?disabled=${off}><legend class="label">${t('What the buyer does')}</legend><div class="choices">${list.map((s) => html`
        <label class="choice"><input type="radio" name="scenario" value=${s} .checked=${scenario === s} @change=${() => { scenario = s; refresh(); }}>
          <b>${t(SCENARIOS[s].title)}</b><span class="body-s muted">${t(SCENARIOS[s].text)}</span></label>`)}</div></fieldset>`,
      actions: button('primary', t('Pay by {rail}', { rail: R.short }), () => run(t('The demo bank is signing'), () => pay(o, scenario)), { disabled: off }),
    };
  }
  if (c.status === 'Taken') return {
    title: t('The buyer claims the USDC'), who: buyer, text: t('Only the receipt’s hash is published. The seller then has {n} seconds to challenge.', { n: WINDOW }),
    actions: button('primary', t('Claim'), () => run(busyText(o.buyer, t('Publishing the hash')), () => claim(o)), { disabled: off }),
  };
  if (c.status === 'Claimed') {
    const left = c.claimed_at + WINDOW - time;
    if (left < 0) return {
      title: t('Nobody challenged'), who: html`${t('Anyone can call this')}`, text: t('The bank document was never shown.'),
      actions: button('primary', t('Release'), () => run(t('Releasing'), () => finalize(o)), { disabled: off }),
    };
    const fine = o.payment?.scenario === 'exact';
    const yes = () => run(busyText(o.seller, t('Confirming')), () => confirm(o)), no = () => run(busyText(o.seller, t('Challenging')), () => challenge(o));
    return {
      title: t('The seller checks their bank'), who: seller,
      text: fine ? t('The money arrived. Confirm, or challenge anyway with a {bond} bond to see the contract check the bank’s signature.', { bond: bondS })
        : t('The money did not arrive as agreed. A challenge costs a {bond} bond.', { bond: bondS }),
      extra: notice('pending', html`${th('Challenge window closes in {left}', { left: html`<span class="chip">${countdown(left)}</span>` })}`),
      actions: html`${button(fine ? 'primary' : 'secondary', t('Confirm payment'), yes, { disabled: off })}${button(fine ? 'secondary' : 'primary', t('Challenge'), no, { disabled: off })}`,
    };
  }
  if (c.status === 'Challenged') {
    const left = c.reveal_by - time, failed = o.verdicts.find((v) => !v.ok && !v.forged);
    if (left < 0) return {
      title: t('No valid proof in time'), who: html`${t('Anyone can call this')}`, text: t('The contract returns the {usdc} to the seller, plus the buyer’s {bond} bond.', { usdc, bond: bondB }),
      actions: button('primary', t('Refund the seller'), () => run(t('Refunding'), () => finalize(o)), { disabled: off }),
    };
    const chip = notice('pending', html`${th('The buyer must prove within {left}', { left: html`<span class="chip">${countdown(left)}</span>` })}`);
    if (failed) return {
      title: t('The contract refused the document'), extra: notice('pending', html`${th('The seller can be refunded in {left}', { left: html`<span class="chip">${countdown(left)}</span>` })}`),
      text: t('The signature is real, the facts are wrong. When time runs out, the seller gets everything back.'),
    };
    return {
      title: t('The buyer proves the payment'), who: buyer, extra: chip,
      text: o.verdicts.length ? t('Forgery refused. Now show the receipt the bank signed.') : t('Show the receipt the bank signed, or try a forged one first.'),
      actions: html`${button('primary', t('Prove payment'), () => run(busyText(o.buyer, t('Checking the bank’s signature on testnet')), () => tryProof(o, false)), { disabled: off, icon: icon.seal() })}
        ${o.verdicts.length ? '' : button('secondary', t('Try a forged signature'), () => run(t('Trying the forged signature'), () => tryProof(o, true)), { disabled: off })}`,
    };
  }
  const settlementTx = o.txs.findLast((tx) => ['prove', 'confirm', 'finalize', 'refund'].includes(tx.fn) && !tx.inferred && isTransactionHash(tx.hash));
  const again = html`<a class="pow-btn pow-btn--primary as-button" href=${publicReceiptHref(o.id, o.escrow, settlementTx?.hash)}>${t('View public receipt')}</a>
    <a class="open" href="#/new">${t('Open another order')}</a>
    ${settlementTx?.fn === 'prove' ? link(`${EXPLORER}/tx/${settlementTx.hash}`, t('View proof transaction')) : ''}`;
  if (c.status === 'Released') return {
    title: t('Released to the buyer'), actions: again,
    text: o.verdicts.some((v) => v.ok) ? t('The signed receipt was accepted. Open the public receipt to check token delivery.')
      : t('Escrow awarded the funds to the buyer. Open the public receipt to check token delivery.'),
  };
  return { title: t('Refunded to the seller'), actions: again, text: t('Escrow awarded the refund to the seller. Open the public receipt to check token delivery.') };
}

/** Before paying: does this order really pay out for the account the seller gave? */
function askedBox(o: Order, off: boolean) {
  const a = o.asked, R = RAILS[o.rail], other = a && a.account !== R.seller;
  if (!a) return '';
  return html`<div class="asked">
    ${checks([a.ok ? { text: t('Pay to {account}. The contract confirms this is the account it will accept.', { account: mask(a.account) }), why: 'pays_to', ok: true }
      : { text: t('Do not pay to {account}', { account: mask(a.account) }), why: '', ok: false, error: 'pays_to: false', plain: t('A real receipt for this account would prove nothing here') }])}
    ${button('ghost', other ? t('Ask about the seller’s account') : t('Ask about a different account'), () => run(t('Asking the contract'), () => askAccount(o, other ? R.seller : R.third)), { disabled: off })}</div>`;
}

const band = (o: Order) => (pilot.id !== o.id ? '' : html`<div class="band" role="status">
  <span class="chip">${t('{n} of {total}', { n: pilot.at + 1, total })}</span><p>${line()}</p>
  ${pilot.on ? button('secondary', t('Take over'), stop) : button('secondary', t('Close'), dismiss)}</div>`);

export function order(id: string | undefined) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return lookedOrder(id); // somebody else's: read it from the contract
  const R = RAILS[o.rail], p = panel(o), last = o.verdicts.at(-1), warn = issuerTrustWarning(o.token, KNOWN_USDC);
  return html`
    ${stage(html`
      ${band(o)}
      <div class="row between"><div><a class="open" href="#/">${t('All orders')}</a><div class="row"><h1 class="display-l" tabindex="-1">${t('Order {id}', { id: o.id })}</h1>${pill(o.chain.status)}${o.escrow === deployment.contracts.escrow ? shareLink(o.id) : ''}</div></div>
        <div class="deal">${amounts(o.usdc, o.fiat, R.fiat)}${rail(o.rail)}</div></div>
      <div class="panel" data-theme="dark">${timeline(steps(o))}
      <div class="bench">
        <div class="col"><section class="act" aria-live="polite">
            <div><h2 class="act__title">${p.title}</h2>${p.who ? html`<p class="body-s muted">${p.who}</p>` : ''}</div>
            <p>${p.text}</p>${p.extra ?? ''}
            ${warn ? notice('pending', t(warn)) : ''}
            ${p.actions ? html`<div class="row">${p.actions}</div>` : ''}
            ${feedback()}
          </section>
          ${terminal(o) ? '' : track(o.usdc, 'none', last && o.payment ? checklist(o.rail, o.payment, last).length : 0)}</div>
        ${o.payment ? keyed(o.verdicts.length, receipt({ issuer: R.issuer, doc: R.doc, code: R.code, scheme: R.scheme, docHash: o.payment.hash, stamp: stamp(last),
          marks: last && checklist(o.rail, o.payment, last) }))
          : html`<p class="blank">${t('The bank’s receipt appears here')}</p>`}
      </div></div>`)}
    <section><h2 class="heading">${t('Transactions')}</h2>${txTable(o.txs, t('Transactions of this order'))}</section>`;
}
