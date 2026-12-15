import { expect, test } from '@playwright/test';
import { resetAndSeed, withDb } from './support/db.js';
import { dialog, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

const NOTE = 'E2E-EXP-1';
const storedExpense = () => withDb(async (c) => (await c.query(
  "SELECT status::text, amount::float AS amount, deleted_at FROM expenses WHERE note = $1", [NOTE])).rows);

test('HR adds an expense; Finance edits it to Paid and then deletes it', async ({ browser }) => {
  // HR: add a Planned expense for W05 from the finance page, picking the worker by search.
  const hrContext = await browser.newContext();
  const hr = await hrContext.newPage();
  await login(hr, 'hr', '/finance');
  await hr.getByRole('button', { name: '+ Add expense' }).click();
  const add = dialog(hr);
  await add.getByRole('combobox', { name: 'Worker' }).fill('W05');
  await add.getByRole('option', { name: /W05/ }).click();
  await add.locator('#f-category').selectOption('Medical insurance');
  await add.locator('#f-amount').fill('750');
  await add.locator('#f-status').selectOption('Planned');
  await add.locator('#f-note').fill(NOTE);
  await add.getByRole('button', { name: 'Save' }).click();
  await expect(add).toHaveCount(0);
  const hrRow = hr.locator('tr', { hasText: NOTE });
  await expect(hrRow).toContainText('Jahid Example');
  await expect(hrRow).toContainText('SAR 750');
  await expect(hrRow).toContainText('Planned');
  // HR may edit but not delete.
  await expect(hrRow.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await hrContext.close();
  expect(await storedExpense()).toMatchObject([{ status: 'Planned', amount: 750, deleted_at: null }]);

  // Finance: edit it to Paid, then delete it.
  const finContext = await browser.newContext();
  const fin = await finContext.newPage();
  await login(fin, 'finance', '/finance');
  const row = fin.locator('tr', { hasText: NOTE });
  await row.getByRole('button', { name: 'Edit' }).click();
  const edit = dialog(fin);
  await expect(edit.locator('#f-status')).toHaveValue('Planned');
  await edit.locator('#f-status').selectOption('Paid');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(row).toContainText('Paid');
  await expect(row).not.toContainText('Planned');
  expect((await storedExpense())[0].status).toBe('Paid');

  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog(fin)).toContainText('Medical insurance · SAR 750');
  await dialog(fin).getByRole('button', { name: 'Delete' }).click();
  await expect(fin.getByRole('status').filter({ hasText: 'Deleted' })).toBeVisible(); // not Next's dev 'Rendering...' indicator
  await expect(fin.locator('tr', { hasText: NOTE })).toHaveCount(0);
  const [stored] = await storedExpense();
  expect(stored.deleted_at).not.toBeNull(); // soft delete
  await finContext.close();
});
