import { readFile, stat } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { resetAndSeed } from './support/db.js';
import { login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

/** The browser's local date (lib/dates todayISO), which the export file names use. */
const browserToday = (page) => page.evaluate(() => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
});

async function download(page, buttonName) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: buttonName }).click();
  const file = await pending;
  const path = await file.path();
  return { name: file.suggestedFilename(), size: (await stat(path)).size, head: (await readFile(path)).subarray(0, 4) };
}

test('Excel and PDF downloads have the expected file names and a non-zero size', async ({ page }) => {
  await login(page, 'viewer', '/reports');
  await expect(page.getByText('20 workers shown', { exact: false })).toBeVisible();
  const today = await browserToday(page);

  const xlsx = await download(page, 'Export to Excel');
  expect(xlsx.name).toBe(`workforce-report-${today}.xlsx`);
  expect(xlsx.size).toBeGreaterThan(0);
  expect(xlsx.head.subarray(0, 2).toString()).toBe('PK'); // a zip container

  const pdf = await download(page, 'Export to PDF');
  expect(pdf.name).toBe(`workers-${today}.pdf`);
  expect(pdf.size).toBeGreaterThan(0);
  expect(pdf.head.toString()).toBe('%PDF');
});
