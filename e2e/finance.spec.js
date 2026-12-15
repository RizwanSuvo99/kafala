import { expect, test } from '@playwright/test';
import { paymentCount, resetAndSeed } from './support/db.js';
import { dashboardNote, dialog, login, profileFigure } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

/** The dashboard's "Company-paid to date" figure (all non-voided payments). */
async function dashboardPaid(page) {
  await page.goto('/');
  return dashboardNote(page, 'Company-paid to date');
}

test('record a payment of 6000 on W03: remaining drops by 6000 and the dashboard "Paid" rises', async ({ page }) => {
  await login(page, 'finance', '/');
  const paidBefore = await dashboardPaid(page);

  await page.goto('/worker/W03');
  await expect(page.getByRole('heading', { name: 'Mizan Demo Hossain', level: 1 })).toBeVisible();
  const remainingBefore = await profileFigure(page, 'Remaining balance');
  expect(remainingBefore).toBe(39000);

  await page.getByRole('button', { name: 'Record payment' }).click();
  await dialog(page).locator('#f-amount').fill('6000');
  await dialog(page).locator('#f-reference').fill('FIN-W03-6000');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('tr', { hasText: 'FIN-W03-6000' })).toContainText('SAR 6,000');
  await expect.poll(() => profileFigure(page, 'Remaining balance')).toBe(remainingBefore - 6000);

  expect(await dashboardPaid(page)).toBe(paidBefore + 6000);
});

test('double-clicking Save creates one payment', async ({ page }) => {
  await login(page, 'finance', '/worker/W04');
  const before = await paymentCount('W04');
  const remaining = await profileFigure(page, 'Remaining balance');
  const posts = [];
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/payments') posts.push(r); });

  await page.getByRole('button', { name: 'Record payment' }).click();
  await dialog(page).locator('#f-amount').fill('2500');
  await dialog(page).locator('#f-reference').fill('DOUBLE-CLICK-1');
  await dialog(page).getByRole('button', { name: 'Save' }).dblclick();
  await expect(dialog(page)).toHaveCount(0);

  await expect(page.locator('tr', { hasText: 'DOUBLE-CLICK-1' })).toHaveCount(1);
  // Every POST that went out has been answered before the DB is counted (a late duplicate cannot slip in after).
  expect(posts.length).toBeGreaterThanOrEqual(1);
  const statuses = await Promise.all(posts.map(async (r) => (await r.response())?.status()));
  expect(statuses.every((s) => s === 201 || s === 200), `statuses ${statuses}`).toBe(true);
  expect(await paymentCount('W04')).toBe(before + 1);
  await expect.poll(() => profileFigure(page, 'Remaining balance')).toBe(remaining - 2500);
  // Every request that did go out carried the same Idempotency-Key.
  const keys = new Set(await Promise.all(posts.map(async (r) => (await r.allHeaders())['idempotency-key'])));
  expect(keys.size).toBe(1);
});

test('void with a reason restores the balance', async ({ page }) => {
  await login(page, 'finance', '/worker/W01');
  const remaining = await profileFigure(page, 'Remaining balance');
  const row = page.locator('tr', { hasText: 'SAMPLE-W01-2' });
  await row.getByRole('button', { name: 'Void' }).click();
  await expect(dialog(page)).toContainText('The balance will go back up by SAR 6,000.');
  // The reason is required.
  await dialog(page).getByRole('button', { name: 'Void' }).click();
  await expect(dialog(page)).toContainText('Enter a reason.');
  await dialog(page).locator('#f-reason').fill('Entered twice by mistake');
  await dialog(page).getByRole('button', { name: 'Void' }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect.poll(() => profileFigure(page, 'Remaining balance')).toBe(remaining + 6000);
  await expect(page.locator('tr', { hasText: 'SAMPLE-W01-2' })).toHaveCount(0);
  await page.getByLabel('Show voided').check();
  await expect(page.locator('tr', { hasText: 'SAMPLE-W01-2' })).toContainText('Voided');
});

test("edit a payment's amount", async ({ page }) => {
  await login(page, 'finance', '/worker/W02');
  expect(await profileFigure(page, 'Remaining balance')).toBe(0);
  const row = page.locator('tr', { hasText: 'SAMPLE-W02-4' });
  await expect(row).toContainText('SAR 6,000');
  await row.getByRole('button', { name: 'Edit' }).click();
  await expect(dialog(page).locator('#f-amount')).toHaveValue('6000');
  await dialog(page).locator('#f-amount').fill('5000');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);

  await expect(page.locator('tr', { hasText: 'SAMPLE-W02-4' })).toContainText('SAR 5,000');
  await expect.poll(() => profileFigure(page, 'Remaining balance')).toBe(1000);
  await expect.poll(() => profileFigure(page, 'Paid')).toBe(23000);
});
