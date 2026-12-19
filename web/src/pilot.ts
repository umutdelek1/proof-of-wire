// "Watch a dispute": the page plays one order by itself, with the same calls the buttons make. For
// people who have a minute. Anyone can take over at any step.
import { job, run } from './job.ts';
import { INTENT_STORAGE } from './intent.ts';
import { challenge, claim, open, pay, prove, take } from './orders.ts';
import { refresh, type Order } from './store.ts';
import { reveal } from './ui.ts';
import { m, t } from './i18n.ts';

const LINES = [
  m('The seller locks 300.00 USDC in the contract.'),
  m('The buyer posts a bond and takes the order.'),
  m('The buyer pays 1,500.00 pesos by bank, and the bank signs a receipt.'),
  m('The buyer claims. Only the receipt’s fingerprint goes on-chain.'),
  m('The seller says the money never came, and disputes.'),
  m('The buyer tries a forged receipt first. The contract asks whose signature it is.'),
  m('Now the receipt the bank really signed.'),
  m('The contract paid the buyer. No arbiter took part, and every step is a transaction you can open below.'),
];
export const pilot: { on: boolean; at: number; id?: string } = { on: false, at: 0 };
export const line = () => t(LINES[pilot.at]);
export const total = LINES.length;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function stop() { pilot.on = false; refresh(); }
export function dismiss() { pilot.id = undefined; refresh(); }

export async function watch() {
  if (job.busy || pilot.on) return;
  let o: Order | undefined;
  const here = () => pilot.on && (!o || location.hash === `#/order/${o.id}`);
  const step = async (at: number, label: string, f: () => Promise<unknown>, focus?: string) => {
    if (!here()) return stop();
    pilot.at = at;
    refresh();
    await wait(at ? 2200 : 0);
    if (!here()) return stop();
    await run(label, f);
    if (job.error) return stop();
    if (focus) reveal(focus);
    await wait(1300);
  };
  Object.assign(pilot, { on: true, at: 0, id: undefined });
  location.hash = '#/new'; // shows the one-time set-up while the demo accounts are made
  await step(0, t('Opening the order on testnet'), async () => {
    const key = 'pow:draft:pilot';
    let id: string;
    try {
      id = localStorage.getItem(key) ?? crypto.randomUUID();
      localStorage.setItem(key, id);
    } catch (cause) { throw new Error(INTENT_STORAGE, { cause }); }
    o = await open({ id, rail: 0, usdc: '300.00', fiat: '1500.00', walletRole: 'buyer', demo: true });
    localStorage.removeItem(key);
    pilot.id = o.id;
    location.hash = `#/order/${o.id}`;
  });
  if (!o) return;
  const order = o;
  await wait(300);
  await step(1, t('Taking the order'), () => take(order));
  await step(2, t('The demo bank is signing'), () => pay(order, 'exact'), '.pow-receipt');
  await step(3, t('Publishing the hash'), () => claim(order));
  await step(4, t('Challenging'), () => challenge(order));
  await step(5, t('Trying the forged signature'), () => prove(order, true), '#checks');
  await step(6, t('Checking the bank’s signature on testnet'), () => prove(order, false), '#checks');
  if (pilot.on) Object.assign(pilot, { on: false, at: LINES.length - 1 });
  refresh();
}
