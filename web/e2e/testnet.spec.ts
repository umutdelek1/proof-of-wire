// The demo, end to end, on the real Stellar testnet.
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installFakeVarial } from './fake-varial.ts';

const deployment = JSON.parse(fs.readFileSync(new URL('../../deploy/testnet.json', import.meta.url), 'utf8'));
const receiptRegistry = JSON.parse(fs.readFileSync(new URL('../../deploy/receipt-deployments.json', import.meta.url), 'utf8'));
const recordedSettlementTx = (id: number): string => {
  const flow = deployment.flows.find((f: { order_id?: number }) => f.order_id === id);
  const settlement = flow?.steps.findLast((s: { fn: string; ok: boolean; tx?: string }) =>
    s.ok && ['prove', 'confirm', 'finalize', 'refund'].includes(s.fn));
  if (typeof settlement?.tx !== 'string') throw new Error(`No recorded settlement transaction for order ${id}`);
  return settlement.tx;
};

const press = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click();
const status = (p: Page, s: string) => expect(p.locator('main .pow-pill').first()).toHaveText(s);
const shot = (p: Page, name: string) => p.screenshot({ path: `test-results/shots/${name}.png`, fullPage: true });

async function toClaimed(p: Page, rail: 'MX' | 'UK', scenario = 'Pays correctly') {
  await p.goto('./#/new');
  if (rail === 'UK') await p.getByText('UK · Faster Payments').click();
  await press(p, 'Open order');
  await press(p, 'Take order');
  await status(p, 'Taken');
  await expect(p.locator('.asked')).toContainText('The contract confirms this is the account');
  await p.getByText(scenario).click();
  await press(p, rail === 'UK' ? 'Pay by Faster Payments' : 'Pay by SPEI');
  await press(p, 'Claim');
  await status(p, 'Claimed');
}

test('SPEI: forged receipt refused, then the signed one releases', async ({ page }) => {
  await toClaimed(page, 'MX');
  await expect(page.locator('.pow-receipt')).toContainText('Hash only');
  await press(page, 'Challenge');
  await status(page, 'Challenged');
  await press(page, 'Try a forged signature');
  await expect(page.locator('#checks')).toContainText('BadSignature');
  await expect(page.locator('.pow-stamp')).toHaveText('Forged');
  await page.waitForTimeout(1200);
  await shot(page, 'spei-forged');
  await press(page, 'Prove payment');
  await status(page, 'Released');
  await expect(page.locator('.pow-stamp')).toHaveText('Verified');
  await expect(page.locator('#checks li[data-ok="true"]')).toHaveCount(8);
  await page.waitForTimeout(1200);
  await shot(page, 'spei-released');
});

test('UK: a pending payment is refused as NotSettled and refunded; a settled one releases', async ({ page }) => {
  await toClaimed(page, 'UK', 'Payment still pending');
  await press(page, 'Challenge');
  await press(page, 'Prove payment');
  await expect(page.locator('#checks')).toContainText('NotSettled');
  await page.getByRole('button', { name: 'Refund the seller' }).click({ timeout: 130_000 });
  await status(page, 'Refunded');
  await page.waitForTimeout(1200);
  await shot(page, 'uk-refunded');

  await toClaimed(page, 'UK');
  await press(page, 'Challenge');
  await press(page, 'Prove payment');
  await status(page, 'Released');
  await expect(page.locator('#checks li[data-ok="true"]')).toHaveCount(9);
  await page.waitForTimeout(1200);
  await shot(page, 'uk-released');
});

test('SPEI: one transfer that names two orders pays for neither', async ({ page }) => {
  await toClaimed(page, 'MX', 'Names two orders');
  await press(page, 'Challenge');
  await press(page, 'Prove payment');
  await expect(page.locator('#checks')).toContainText('MissingReference');
  await page.waitForTimeout(1200);
  await shot(page, 'spei-two-orders');
});

test('SPEI with a wallet as the buyer: nobody challenges, released, receipt never shown', async ({ page }) => {
  const w = await installFakeVarial(page);
  await page.goto('./');
  await press(page, 'Connect wallet');
  await page.getByText('Varial', { exact: true }).click();
  await expect(page.locator('.wallet')).toContainText(w.address.slice(0, 4));
  await toClaimed(page, 'MX');
  expect(w.signed.length).toBe(3); // demo USDC, take, claim
  await page.getByRole('button', { name: 'Release' }).click({ timeout: 100_000 });
  await status(page, 'Released');
  await expect(page.locator('.pow-receipt')).toContainText('Hash only');
  await shot(page, 'wallet-released');
});

test('Mint: launch, deposit, four failed attacks, redeem, payout', async ({ page }) => {
  await page.goto('./#/mint');
  await press(page, 'Launch a mint');
  await page.getByRole('button', { name: 'Deposit by SPEI' }).click({ timeout: 240_000 });
  await page.getByRole('button', { name: 'Mint', exact: true }).click();
  await expect(page.locator('.pow-stamp')).toHaveText('Minted');
  const tries = page.getByRole('button', { name: 'Try it' });
  for (const [i, error] of ['BadSignature', 'BadSignature', 'CepAlreadyUsed', 'NoticeNotOver'].entries()) {
    await expect(tries.nth(i)).toBeEnabled();
    await tries.nth(i).click();
    await expect(page.locator('.attack').nth(i)).toContainText(error);
  }
  await expect(page.locator('.figures').first()).toContainText('1,500.00wMXN');
  await press(page, 'Redeem');
  await press(page, 'Pay and prove');
  await expect(page.getByText('500.00 MXN went back to')).toBeVisible();
  await expect(page.locator('.figures').first()).toContainText('1,000.00wMXN');
  await shot(page, 'mint');
});

test('Mint with a wallet as the depositor', async ({ page }) => {
  const w = await installFakeVarial(page);
  await page.goto('./#/mint');
  await press(page, 'Connect wallet');
  await page.getByText('Varial', { exact: true }).click();
  await expect(page.locator('.wallet')).toContainText(w.address.slice(0, 4));
  await press(page, 'Launch a mint');
  await page.getByRole('button', { name: 'Deposit by SPEI' }).click({ timeout: 240_000 });
  await page.getByRole('button', { name: 'Mint', exact: true }).click();
  await expect(page.locator('.figures').first()).toContainText('1,500.00wMXN');
  await press(page, 'Redeem');
  await press(page, 'Pay and prove');
  await expect(page.getByText('500.00 MXN went back to')).toBeVisible();
  expect(w.signed.length).toBe(4); // demo USDC, trust wMXN, open_account, redeem
});

test('Engine: five schemes verify, altered documents do not; recorded order reads live', async ({ page }) => {
  await page.goto('./#/engine');
  await press(page, 'Verify all five');
  await expect(page.locator('.scheme .pow-pill', { hasText: 'Verified' })).toHaveCount(5);
  for (const id of ['mx', 'uk', 'in', 'sa', 'p256']) {
    await page.locator(`#scheme-${id}`).getByRole('button', { name: 'Flip one bit' }).click();
    await expect(page.locator(`#scheme-${id} .pow-checks`)).toContainText('Altered document refused');
  }
  await shot(page, 'engine');
  await page.goto('./#/recorded/3');
  await expect(page.getByText('The contract says')).toContainText('Refunded');
});

test('Watch a dispute: the page plays it to the end by itself', async ({ page }) => {
  await page.goto('./');
  await press(page, 'Watch a dispute');
  await expect(page.locator('#checks')).toContainText('BadSignature', { timeout: 180_000 });
  await status(page, 'Released');
  await expect(page.locator('.band')).toContainText('The contract accepted the proof');
  await expect(page.locator('#checks li[data-ok="true"]')).toHaveCount(8);
  await shot(page, 'watched');
  const orderUrl = page.url();
  await expect(page.getByRole('link', { name: 'View proof transaction' })).toHaveAttribute('href', /\/tx\/[a-f0-9]{64}$/);
  await page.getByRole('link', { name: 'View public receipt' }).click();
  await expect(page).toHaveURL(/#\/receipt\/testnet\/C[A-Z2-7]{55}\/\d+\?tx=[a-f0-9]{64}$/);
  await expect(page.getByRole('heading', { name: /Order receipt \d+/ })).toBeVisible();
  await expect(page.locator('.act')).toContainText('Released to the buyer, proven');
  const receiptUrl = page.url();
  const viewer = await page.context().browser()!.newPage();
  try {
    await viewer.goto(receiptUrl);
    await expect(viewer.getByText('Token transfer verified on Stellar.')).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'Inspect token transfer' })).toHaveAttribute('href', /\/tx\/[a-f0-9]{64}$/);
    const otherTx = recordedSettlementTx(1);
    await viewer.goto(receiptUrl.replace(/tx=[a-f0-9]{64}$/, `tx=${otherTx}`));
    await expect(viewer.getByText('Token delivery could not be verified for this order.')).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'Inspect token transfer' })).toHaveCount(0);
  } finally {
    await viewer.close();
  }

  // A local recovery can establish the result from chain state without confirming the original hash.
  const id = new URL(orderUrl).hash.split('/').at(-1);
  await page.evaluate((orderId) => {
    const key = 'proof-of-wire/v2';
    const saved: { orders: { id: string; txs: { fn: string; inferred?: boolean }[] }[] } = JSON.parse(localStorage.getItem(key)!);
    const tx = saved.orders.find((order) => order.id === orderId)?.txs.find((entry) => entry.fn === 'prove');
    if (!tx) throw new Error('Expected a local proof transaction');
    tx.inferred = true;
    localStorage.setItem(key, JSON.stringify(saved));
  }, id);
  await page.goto(orderUrl);
  await page.reload();
  await status(page, 'Released');
  await expect(page.getByRole('link', { name: 'View proof transaction' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View public receipt' })).toBeVisible();
});

test('Before paying: the contract says which account it will accept', async ({ page }) => {
  await page.goto('./#/new');
  await press(page, 'Open order');
  await press(page, 'Take order');
  await expect(page.locator('.asked')).toContainText('Pay to ••••0111');
  await press(page, 'Ask about a different account');
  await expect(page.locator('.asked')).toContainText('Do not pay to ••••0999');
});

test('Registry: the five keys are in the contract, the forger\u2019s is not; a dispute in Spanish, then its link in another browser', async ({ page, browser }) => {
  await page.goto('./#/engine/keys');
  await expect(page.locator('.registered .pow-pill', { hasText: 'Active' })).toHaveCount(5);
  await expect(page.locator('.registered li').last()).toContainText('Not registered');
  await expect(page.locator('.roles')).toContainText('0 seconds');
  await expect(page.getByRole('link', { name: 'See that run' })).toHaveAttribute('href', /shared-registry\/TESTNET\.md$/);
  await shot(page, 'registry');

  await page.setViewportSize({ width: 390, height: 780 }); // and the verdict comes to a phone's screen
  await page.goto('./?lang=es#/new');
  await press(page, 'Abrir orden');
  await press(page, 'Tomar orden');
  await press(page, 'Pagar por SPEI');
  await press(page, 'Reclamar');
  await press(page, 'Impugnar');
  await press(page, 'Probar el pago');
  await status(page, 'Liberada');
  await expect(page.locator('.pow-stamp')).toHaveText('Verificado');
  await expect(page.locator('.pow-stamp')).toBeInViewport();
  await expect(page.locator('#checks')).toBeInViewport({ ratio: 1 });
  await shot(page, 'spei-es');

  await expect(page.getByRole('button', { name: 'Compartir esta orden' })).toBeVisible();
  const other = await (await browser.newContext()).newPage();
  await other.goto(page.url().replace('lang=es', 'lang=en'));
  await status(other, 'Released');
  await expect(other.locator('.act')).toContainText('Released to the buyer, proven');
  await expect(other.locator('#checks li[data-ok="true"]')).toHaveCount(8);
  await other.context().close();
});

test('Anyone can open an order by its number: how it ended is read from the contracts', async ({ page }) => {
  for (const [id, end, text] of [['1', 'Released', 'Nobody had to prove anything'], ['2', 'Released', 'accepted the signed receipt'], ['3', 'Refunded', 'no valid receipt in time'], ['4', 'Released', 'accepted the signed receipt']] as const) {
    await page.goto(`./#/order/${id}`);
    await status(page, end);
    await expect(page.locator('.act')).toContainText(text);
  }
  await shot(page, 'shared');
  await page.goto('./#/order/99999999');
  await expect(page.locator('h1')).toHaveText('Order not found');

  // Recent transactions come from Stellar RPC, older ones from the Stellar Expert archive.
  const transferVerified = /Token transfer verified (on Stellar\.|from the Stellar Expert archive\.)/;
  await page.goto('./#/recorded/2');
  await page.getByRole('link', { name: 'View public receipt' }).click();
  const receipt = page.url();
  await expect(page.locator('.act')).toContainText('Released to the buyer, proven');
  await expect(page.getByRole('button', { name: 'Share receipt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy sha256' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View recorded transactions' })).toHaveAttribute('href', '#/recorded/2');
  await page.goto(receipt.replace(/\/2$/, '/1'));
  await expect(page.locator('.act')).toContainText('Nobody had to prove anything');
  await expect(page.getByText('Verified', { exact: true })).toHaveCount(0);
  await expect(page.getByText(transferVerified)).toBeVisible();
  await page.goto(receipt.replace(/\/2$/, '/3'));
  await expect(page.locator('.act')).toContainText('Refunded to the seller');
  await expect(page.getByText(transferVerified)).toBeVisible();
  const otherEscrow = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
  await page.goto(receipt.replace(/C[A-Z2-7]{55}/, otherEscrow));
  await expect(page.getByText('This receipt points to a different Stellar testnet deployment.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Original escrow on Stellar Expert' })).toHaveAttribute('href', new RegExp(`/contract/${otherEscrow}$`));

  const tx = recordedSettlementTx(2);
  await page.route('https://soroban-testnet.stellar.org/**', async (route) => {
    const request = route.request().postDataJSON();
    if (request?.method !== 'getTransaction' || request.params?.hash !== tx) return route.continue();
    await route.fulfill({ json: { jsonrpc: '2.0', id: request.id, result: {
      txHash: tx, status: 'NOT_FOUND', latestLedger: 20, oldestLedger: 10,
      latestLedgerCloseTime: 20, oldestLedgerCloseTime: 10,
    } } });
  });
  await page.goto(receipt);
  await page.reload();
  await expect(page.locator('.act')).toContainText('Released to the buyer, proven');
  // Without RPC history the receipt checks the same transfer in the archive copy, matched by its hash.
  await expect(page.getByText('Token transfer verified from the Stellar Expert archive.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inspect token transfer' })).toHaveAttribute('href', new RegExp(`/tx/${tx}$`));

  // Without the archive as well, delivery stays unverified and the transaction stays one click away.
  await page.route(`https://api.stellar.expert/explorer/testnet/tx/${tx}`, (route) => route.fulfill({ status: 404, json: {} }));
  await page.reload();
  await expect(page.locator('.act')).toContainText('Released to the buyer, proven');
  await expect(page.getByText('Transaction history is unavailable from this Stellar RPC.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inspect referenced transaction' })).toHaveAttribute('href', new RegExp(`/tx/${tx}$`));
  await expect(page.getByRole('link', { name: 'Inspect token transfer' })).toHaveCount(0);
});

test('A previous testnet deployment keeps its receipt and transfer separate from the current order ID', async ({ page }) => {
  const prior = receiptRegistry.deployments[0];
  const path = `./#/receipt/testnet/${prior.escrow}/2`;
  const activeTx = recordedSettlementTx(2);
  await page.goto(`./#/receipt/testnet/${deployment.contracts.escrow}/2`);
  await expect(page.getByRole('link', { name: 'Inspect token transfer' })).toHaveAttribute('href', new RegExp(`/tx/${activeTx}$`));
  await page.goto(`${path}?tx=${activeTx}`);
  await expect(page.locator('.act')).toContainText('Released to the buyer, proven');
  await expect(page.getByRole('link', { name: 'Contract on Stellar Expert' })).toHaveAttribute('href', new RegExp(`/contract/${prior.escrow}$`));
  await expect(page.getByRole('link', { name: 'Inspect token transfer' })).toHaveAttribute('href', new RegExp(`/tx/${prior.settlements['2']}$`));
  await expect(page.getByRole('link', { name: 'View recorded transactions' })).toHaveCount(0);
});
