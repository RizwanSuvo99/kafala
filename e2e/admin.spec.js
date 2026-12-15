import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { resetAndSeed, truncateBusinessData, withDb } from './support/db.js';
import { dialog, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

const counts = () => withDb(async (c) => (await c.query(
  'SELECT (SELECT count(*) FROM workers)::int AS workers, (SELECT count(*) FROM payments)::int AS payments, (SELECT count(*) FROM expenses)::int AS expenses')).rows[0]);

/** Today in Asia/Riyadh, as the backup file name uses it. */
const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());

async function downloadBackup(page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup' }).click();
  const file = await pending;
  const path = await file.path();
  return { name: file.suggestedFilename(), path, json: JSON.parse(await readFile(path, 'utf8')) };
}

async function sampleReset(page) {
  await page.getByRole('button', { name: 'Reset to sample data' }).click();
  await expect(dialog(page)).toContainText('Reset all data?');
  await dialog(page).getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sample data loaded: 20 workers, 41 payments, 5 expenses.' })).toBeVisible(); // not Next's dev 'Rendering...' indicator
}

test('download a backup', async ({ page }) => {
  await login(page, 'admin', '/settings');
  const backup = await downloadBackup(page);
  expect(backup.name).toBe(`backup-${riyadhToday()}.json`);
  expect(backup.json.version).toBe(2);
  expect(backup.json.workers).toHaveLength(20);
  expect(backup.json.payments).toHaveLength(41);
  expect(JSON.stringify(backup.json)).not.toMatch(/password|e2e\.test/i); // no users or credentials
});

test('sample-reset puts the sample data back', async ({ page }) => {
  await login(page, 'admin', '/worker/W03');
  // Change something first: archive W03.
  await page.getByRole('button', { name: 'Archive worker' }).click();
  await dialog(page).getByRole('button', { name: 'Archive', exact: true }).click();
  await page.waitForURL((u) => u.pathname === '/workers');
  await expect(page.getByText('19 workers shown')).toBeVisible();

  await page.goto('/settings');
  await sampleReset(page);
  expect(await counts()).toEqual({ workers: 20, payments: 41, expenses: 5 });
  await page.goto('/workers');
  await expect(page.getByText('20 workers shown')).toBeVisible();
});

test('import is refused while the database is not empty', async ({ page }) => {
  const token = await login(page, 'admin', '/settings');
  await expect(page.getByText('Import is only possible while the database is empty.')).toBeVisible();
  await expect(page.locator('input[type=file]')).toBeDisabled();
  const backup = await downloadBackup(page);
  const res = await page.request.post('/api/v1/admin/import', { headers: { Authorization: `Bearer ${token}` }, data: backup.json });
  expect(res.status()).toBe(409);
  expect((await res.json()).error.message).toBe('Import is only possible while the database is empty.');
});

test('import a backup into an empty database', async ({ page }) => {
  await login(page, 'admin', '/settings');
  await sampleReset(page);
  const backup = await downloadBackup(page);
  await truncateBusinessData();
  expect(await counts()).toEqual({ workers: 0, payments: 0, expenses: 0 });

  await page.reload();
  const file = page.locator('input[type=file]');
  await expect(file).toBeEnabled();
  await expect(page.getByText('Import is only possible while the database is empty.')).toHaveCount(0);
  await file.setInputFiles(backup.path);
  await expect(dialog(page)).toContainText('Import this backup?');
  await dialog(page).getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Backup imported: 20 workers, 41 payments, 5 expenses.' })).toBeVisible(); // not Next's dev 'Rendering...' indicator
  expect(await counts()).toEqual({ workers: 20, payments: 41, expenses: 5 });

  await page.goto('/worker/W03');
  await expect(page.getByRole('heading', { name: 'Mizan Demo Hossain', level: 1 })).toBeVisible();
});
