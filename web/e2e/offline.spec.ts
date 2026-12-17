// No testnet needed: layout and wallet connection.
import { expect, test } from '@playwright/test';
import { installFakeVarial } from './fake-varial.ts';

for (const width of [360, 1280]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const r of ['', 'new', 'recorded/1', 'recorded/2', 'recorded/3', 'recorded/4', 'mint', 'engine']) {
      await page.goto(`./#/${r}`);
      await page.reload();
      await expect(page.locator('h1')).toBeVisible();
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

test('a changed amount breaks the bank’s signature', async ({ page }) => {
  await page.goto('./');
  const answer = page.locator('.answer'), amount = page.getByLabel('Amount on the receipt, in pesos');
  await expect(answer).toContainText('The bank signed exactly this.');
  const before = await page.locator('.slip__print path').getAttribute('d');
  await amount.fill('1500.01');
  await expect(answer).toContainText('The bank did not sign this.');
  await expect(answer).toContainText('BadSignature');
  expect(await page.locator('.slip__print path').getAttribute('d')).not.toBe(before);
  await page.getByRole('button', { name: 'Put back 1,500.00' }).click();
  await expect(answer).toContainText('The bank signed exactly this.');
  await expect(page.locator('.slip .pow-stamp')).toContainText('Signed');
});
