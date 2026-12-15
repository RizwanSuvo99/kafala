import { expect, test } from '@playwright/test';
import { resetAndSeed } from './support/db.js';
import { dashboardNote, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

const paidInPeriod = (page) => dashboardNote(page, 'Paid in period');

test('the date range changes "Paid in period"', async ({ page }) => {
  await login(page, 'viewer', '/');
  const initial = await paidInPeriod(page);

  // December 2026: one 6,000 sample installment each for the 14 workers with any payment.
  await page.getByLabel('From', { exact: true }).fill('2026-12-01');
  await page.waitForURL((u) => u.searchParams.get('from') === '2026-12-01');
  await page.getByLabel('To', { exact: true }).fill('2026-12-10');
  await page.waitForURL((u) => u.searchParams.get('to') === '2026-12-10');
  await expect.poll(() => paidInPeriod(page)).toBe(84000);
  expect(initial).not.toBe(84000);

  // November 2026: the 11 workers with two or more sample installments.
  await page.getByLabel('From', { exact: true }).fill('2026-11-01');
  await page.waitForURL((u) => u.searchParams.get('from') === '2026-11-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-30');
  await page.waitForURL((u) => u.searchParams.get('to') === '2026-11-30');
  await expect.poll(() => paidInPeriod(page)).toBe(66000);

  // An end before the start is refused in place, without a request.
  await page.getByLabel('From', { exact: true }).fill('2026-12-20');
  await expect(page.getByText('The end date must be on or after the start date.')).toBeVisible();
});

test('the Iqama alerts list W14 first', async ({ page }) => {
  await login(page, 'viewer', '/');
  const alerts = page.locator('section', { has: page.getByRole('heading', { name: 'Iqama alerts' }) }).locator('li');
  await expect(alerts.first()).toBeVisible();
  await expect(alerts.first().getByRole('link')).toHaveAttribute('href', '/worker/W14');
  await expect(alerts.first()).toContainText('Tariq Demo');
  await expect(alerts.first()).toContainText('2026-09-27');
  await expect(alerts.first()).toContainText('Expired');
});
