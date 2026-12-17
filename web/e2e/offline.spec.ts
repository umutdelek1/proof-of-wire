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

test('four receipts: the real one pays the buyer, the others send the USDC back', async ({ page }) => {
  await page.goto('./');
  const panel = page.locator('.try'), answer = page.locator('.answer');
  const paid = (who: string, v: string) => expect(page.locator(`.ends [data-who="${who}"]`)).toContainText(v);
  await expect(answer).toContainText('The buyer is paid');
  await paid('buyer', '300.00');
  await expect(panel.locator('li[data-ok="true"]')).toHaveCount(5);
  for (const [tab, error, passed] of [['Paid half', 'WrongAmount', 2], ['Someone else paid', 'WrongPayer', 1], ['Edited receipt', 'BadSignature', 4]] as const) {
    await page.getByRole('button', { name: tab }).click();
    await expect(answer).toContainText(error);
    await expect(panel.locator('li[data-ok="true"]')).toHaveCount(passed);
    await expect(panel.locator('.pow-stamp')).toContainText('Refused');
    await paid('seller', '300.00');
    await paid('buyer', '0.00');
  }
});
