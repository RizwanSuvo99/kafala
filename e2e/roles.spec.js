import { expect, test } from '@playwright/test';
import { paymentCount, resetAndSeed } from './support/db.js';
import { dialog, fillWorkerForm, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

const ACTIONS = /^\+? ?(Add new worker|Edit worker|Archive worker|Update amount|Record payment|\+ Add expense|Add expense|Edit|Void|Delete|Restore)$/;

test('viewer sees no action buttons on /workers, /finance or /worker/W01', async ({ page }) => {
  await login(page, 'viewer', '/workers');
  await expect(page.locator('a[href="/worker/W01"]')).toBeVisible();
  await expect(page.getByRole('button', { name: ACTIONS })).toHaveCount(0);
  await expect(page.getByText('Show archived')).toHaveCount(0);

  await page.goto('/finance');
  // Wait for both tables (installments and expenses), so the check below runs on the loaded page.
  await expect(page.getByRole('link', { name: 'Rafiqul Sample' }).first()).toBeVisible();
  await expect(page.locator('table')).toHaveCount(2);
  await expect(page.getByRole('button', { name: ACTIONS })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);

  await page.goto('/worker/W01');
  await expect(page.getByRole('heading', { name: 'Rafiqul Sample', level: 1 })).toBeVisible();
  await expect(page.locator('tr', { hasText: 'SAMPLE-W01-1' })).toBeVisible();
  await expect(page.locator('table')).toHaveCount(3); // installment plan, payments, expenses
  await expect(page.getByRole('button', { name: ACTIONS })).toHaveCount(0);
});

test('HR can add a worker but the amount field is read-only', async ({ page }) => {
  await login(page, 'hr', '/workers');
  await page.getByRole('button', { name: '+ Add new worker' }).click();
  const amount = dialog(page).locator('#f-amount');
  await expect(amount).toHaveAttribute('readonly', '');
  await expect(amount).not.toBeEditable();
  await fillWorkerForm(page, { name: 'HR Added Worker', iqama: '2999000101', passport: 'HRADD001' });
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await page.waitForURL((u) => u.pathname === '/worker/W21');
  await expect(page.getByRole('heading', { name: 'HR Added Worker', level: 1 })).toBeVisible();
  // HR has no workers:update-amount or payments:create.
  await expect(page.getByRole('button', { name: 'Update amount' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
});

test('Finance can record a payment but has no "Edit worker"', async ({ page }) => {
  await login(page, 'finance', '/worker/W09');
  await expect(page.getByRole('heading', { name: 'Imran Sample Khan', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit worker' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archive worker' })).toHaveCount(0);
  const before = await paymentCount('W09');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await dialog(page).locator('#f-reference').fill('ROLE-FIN-1');
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('tr', { hasText: 'ROLE-FIN-1' })).toBeVisible();
  expect(await paymentCount('W09')).toBe(before + 1);
});

test("POST /api/v1/payments with the viewer's token returns 403", async ({ page }) => {
  const token = await login(page, 'viewer', '/');
  const workers = await page.request.get('/api/v1/workers?q=W02', { headers: { Authorization: `Bearer ${token}` } });
  expect(workers.status()).toBe(200);
  const w02 = (await workers.json()).data.find((w) => w.code === 'W02');
  const before = await paymentCount('W02');
  const res = await page.request.post('/api/v1/payments', {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
    data: { workerId: w02.id, amount: 100, date: '2026-12-01', method: 'Cash', reference: 'VIEWER-403', note: '' },
  });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.status).toBe(403);
  expect(await paymentCount('W02')).toBe(before);
});
