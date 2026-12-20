// No testnet needed: layout and wallet connection.
import { expect, test } from '@playwright/test';
import { installFakeVarial } from './fake-varial.ts';

for (const width of [360, 1280]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const r of ['', 'new', 'proof-center', 'recorded/1', 'recorded/2', 'recorded/3', 'recorded/4', 'mint', 'engine']) {
      await page.goto(`./#/${r}`);
      await page.reload();
      await expect(page.locator('h1')).toBeVisible();
      if (r === 'proof-center') {
        await expect(page.getByRole('heading', { name: 'Proof Center' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Inspect settlement transaction' })).toHaveCount(4);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r).toBeLessThanOrEqual(0);
    }
  });
}

test('connects Varial through Stellar Wallets Kit', async ({ page }) => {
  const w = await installFakeVarial(page);
  await page.goto('./');
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByText('Varial', { exact: true }).click();
  await expect(page.locator('.wallet')).toContainText(`Varial ${w.address.slice(0, 4)}…${w.address.slice(-4)}`);
});

test('refuses a wallet that is not on testnet', async ({ page }) => {
  await installFakeVarial(page, 'Public Global Stellar Network ; September 2015');
  await page.goto('./');
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await page.getByText('Varial', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Switch it to Testnet');
});

test('four receipts: the real one pays the buyer, the others send the USDC back', async ({ page }) => {
  await page.goto('./');
  const scene = page.locator('.try'), answer = page.locator('.answer');
  await expect(scene).toHaveAttribute('data-end', 'buyer');
  await expect(answer).toContainText('The buyer gets the USDC');
  await expect(scene.locator('li[data-ok="true"]')).toHaveCount(5);
  for (const [tab, error, passed] of [['Paid half', 'WrongAmount', 2], ['Someone else paid', 'WrongPayer', 1], ['Edited receipt', 'BadSignature', 4]] as const) {
    await page.getByRole('button', { name: tab }).click();
    await expect(answer).toContainText(error);
    await expect(answer).toContainText('The seller keeps the USDC');
    await expect(scene.locator('li[data-ok="true"]')).toHaveCount(passed);
    await expect(scene.locator('.pow-stamp')).toContainText('Refused');
    await expect(scene).toHaveAttribute('data-end', 'seller');
  }
});

test('Spanish: from the address, from the switch, and after a reload', async ({ page }) => {
  await page.goto('./?lang=es');
  await expect(page.locator('h1')).toContainText('El banco ya lo firmó.');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.locator('.answer')).toContainText('El comprador recibe los USDC');
  await page.goto('./#/engine');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('h1')).toHaveText('One engine, five kinds of signature');
  // A pending transaction write must not delay the language preference past a reload.
  await page.evaluate(() => new Promise<void>((locked) => {
    void navigator.locks.request('proof-of-wire/v2:write', async () => {
      locked();
      await new Promise(() => {}); // navigation releases the document's lock
    });
  }));
  await page.getByRole('button', { name: 'Español' }).click();
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Un motor, cinco tipos de firma');
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const r of ['', 'new', 'recorded/3', 'recorded/4', 'mint', 'engine']) {
      await page.goto(`./#/${r}`);
      await page.reload();
      await expect(page.locator('h1')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} ${r}`).toBeLessThanOrEqual(0);
    }
  }
});

test.describe('a browser in Spanish', () => {
  test.use({ locale: 'es-CL' });
  test('opens the site in Spanish', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('h1')).toContainText('El banco ya lo firmó.');
  });
});

test('the example for builders is the tested file', async ({ page }) => {
  await page.goto('./#/engine/build');
  await expect(page.locator('#build')).toBeInViewport();
  await expect(page.locator('#build pre')).toContainText('engine.consume_spei(&me, &key_id, &signed, &sig)');
});

test('on a phone, choosing a receipt brings the answer on screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('./');
  await expect(page.locator('.answer')).not.toBeInViewport();
  await page.getByRole('button', { name: 'Edited receipt' }).click();
  await expect(page.locator('.answer')).toContainText('The seller keeps the USDC');
  await expect(page.locator('.answer')).toBeInViewport({ ratio: 1 });
});

test('the scroll bar is out of sight until the mouse comes to the edge, and can be dragged', async ({ page }) => {
  await page.goto('./');
  const thumb = page.locator('.scrollbar i'), top = () => page.evaluate(() => scrollY);
  expect(await page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBe(0);
  const shown = () => thumb.evaluate((e) => getComputedStyle(e, '::before').opacity);
  const b = (await thumb.boundingBox())!;
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBe(300);
  expect(await shown()).toBe('0');
  await page.mouse.wheel(0, -300);
  await expect.poll(top).toBe(0);
  await page.mouse.move(b.x + 3, b.y + 20);
  await expect.poll(shown).toBe('1');
  await page.mouse.down();
  await page.mouse.move(b.x + 3, b.y + 320);
  await page.mouse.up();
  expect(await top()).toBeGreaterThan(600);
  expect((await thumb.boundingBox())!.y).toBeCloseTo(b.y + 300, -1);
  await page.keyboard.press('Home');
  await expect.poll(top).toBe(0);
});
