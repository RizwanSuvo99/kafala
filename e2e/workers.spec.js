import { expect, test } from '@playwright/test';
import { resetAndSeed } from './support/db.js';
import { dialog, fillWorkerForm, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

const card = (page, code) => page.locator(`a[href="/worker/${code}"]`);

test('search "2000000003" finds W03', async ({ page }) => {
  await login(page, 'viewer', '/workers');
  await page.getByRole('searchbox', { name: 'Search by name, ID, Iqama or passport' }).fill('2000000003');
  await page.waitForURL((u) => u.searchParams.get('q') === '2000000003');
  await expect(page.getByText('1 workers shown')).toBeVisible();
  await expect(card(page, 'W03')).toBeVisible();
  await expect(card(page, 'W03')).toContainText('Mizan Demo Hossain');
  await expect(page.locator('a[href^="/worker/W"]')).toHaveCount(1);
});

test('pagination reaches page 2', async ({ page }) => {
  await login(page, 'viewer', '/workers');
  await expect(page.getByText('Page 1 of 2')).toBeVisible();
  await expect(card(page, 'W01')).toBeVisible();
  await page.getByRole('navigation', { name: 'Pagination' }).getByRole('button', { name: /Next/ }).click();
  await page.waitForURL((u) => u.searchParams.get('page') === '2');
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  await expect(card(page, 'W13')).toBeVisible();
  await expect(card(page, 'W20')).toBeVisible();
  await expect(card(page, 'W01')).toHaveCount(0);
});

test('adding a worker navigates to W21', async ({ page }) => {
  await login(page, 'admin', '/workers');
  await page.getByRole('button', { name: '+ Add new worker' }).click();
  await fillWorkerForm(page, { name: 'E2E Added Worker', iqama: '2999000201', passport: 'ADDW0001', amount: 24000 });
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await page.waitForURL((u) => u.pathname === '/worker/W21');
  await expect(page.getByRole('heading', { name: 'E2E Added Worker', level: 1 })).toBeVisible();
  await expect(page.getByText('SAR 24,000').first()).toBeVisible();
});

test('a duplicate Iqama shows the field error', async ({ page }) => {
  await login(page, 'hr', '/workers');
  await page.getByRole('button', { name: '+ Add new worker' }).click();
  await fillWorkerForm(page, { name: 'Duplicate Iqama', iqama: '2000000003', passport: 'DUPIQ001' });
  const res = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/workers');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  expect((await res).status()).toBe(409);
  const iqama = dialog(page).locator('#f-iqama');
  await expect(iqama).toHaveAttribute('aria-invalid', 'true');
  await expect(iqama).toBeFocused();
  await expect(dialog(page).locator('label', { has: page.locator('#f-iqama') })).toContainText('Another worker already has this Iqama number.');
  // The typed values are kept.
  await expect(dialog(page).locator('#f-name')).toHaveValue('Duplicate Iqama');
});

test('archive, then restore as Admin', async ({ page }) => {
  await login(page, 'admin', '/workers');
  const shown = page.getByText(/^\d+ workers shown$/);
  const total = Number.parseInt(await shown.innerText(), 10); // 20, or 21 after the add test
  await page.goto('/worker/W02');
  await page.getByRole('button', { name: 'Archive worker' }).click();
  await dialog(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await page.waitForURL((u) => u.pathname === '/workers');
  await expect(page.getByText(`${total - 1} workers shown`)).toBeVisible();
  await expect(card(page, 'W02')).toHaveCount(0);

  // The checkbox follows the URL, so it changes once the navigation lands: click, then wait for both.
  await page.getByLabel('Show archived').click();
  await page.waitForURL((u) => u.searchParams.get('archived') === '1');
  await expect(page.getByLabel('Show archived')).toBeChecked();
  await expect(card(page, 'W02')).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Worker restored.' })).toBeVisible(); // not Next's dev 'Rendering...' indicator
  await expect(card(page, 'W02')).toHaveCount(0);

  await page.getByLabel('Show archived').click();
  await expect(page.getByLabel('Show archived')).not.toBeChecked();
  await expect(page.getByText(`${total} workers shown`)).toBeVisible();
  await expect(card(page, 'W02')).toBeVisible();
});
