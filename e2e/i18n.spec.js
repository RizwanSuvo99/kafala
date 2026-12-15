import { expect, test } from '@playwright/test';
import { resetAndSeed } from './support/db.js';
import { dialog, fillWorkerForm, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

test('switch to Arabic, then dir=rtl, then a server field error appears in Arabic', async ({ page }) => {
  await login(page, 'hr', '/workers');
  await page.getByRole('button', { name: 'العربية' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByRole('heading', { name: 'جميع العمال', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: '+ إضافة عامل' }).click();
  await fillWorkerForm(page, { name: 'Arabic Duplicate', iqama: '2000000003', passport: 'ARDUP001' });
  const res = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/workers');
  await dialog(page).getByRole('button', { name: 'حفظ' }).click();
  const body = await (await res).json();
  expect(body.error.fields.iqama).toBe('Another worker already has this Iqama number.'); // English on the wire
  const iqama = dialog(page).locator('#f-iqama');
  await expect(iqama).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog(page).locator('label', { has: page.locator('#f-iqama') })).toContainText('يوجد عامل آخر لديه رقم الإقامة هذا.');
  await expect(dialog(page)).not.toContainText('Another worker already has this Iqama number.');

  // The choice is saved on the account: a fresh sign-in comes back in Arabic.
  await dialog(page).getByRole('button', { name: 'إغلاق' }).click();
  const fresh = await page.context().browser().newContext();
  const again = await fresh.newPage();
  await login(again, 'hr', '/workers');
  await expect(again.locator('html')).toHaveAttribute('dir', 'rtl');
  await fresh.close();
});
