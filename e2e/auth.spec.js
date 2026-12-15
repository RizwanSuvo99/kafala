import { expect, test } from '@playwright/test';
import { paymentCount, resetAndSeed } from './support/db.js';
import { USERS, dialog, isRefreshResponse, login } from './support/helpers.js';

test.beforeAll(() => resetAndSeed());

test('login lands on the dashboard', async ({ page }) => {
  await login(page, 'admin', '/');
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  await expect(page.getByText(USERS.admin.fullName)).toBeVisible();
});

test('a wrong password shows the message', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(USERS.viewer.email);
  await page.getByLabel('Password', { exact: true }).fill('Fake-wrong-pw-9');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('form [role=alert]')).toHaveText('Email or password is incorrect.');
  expect(new URL(page.url()).pathname).toBe('/login');
});

test('firstlogin is forced to change the password', async ({ page }) => {
  const u = USERS.firstlogin;
  await page.goto('/login');
  await page.getByLabel('Email').fill(u.email);
  await page.getByLabel('Password', { exact: true }).fill(u.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname === '/account');
  await expect(page.getByText('Choose a new password before you continue.', { exact: false })).toBeVisible();

  // Any other page sends the user back to the password change.
  await page.goto('/workers');
  await page.waitForURL((url) => url.pathname === '/account');

  await page.getByLabel('Current password').fill(u.password);
  await page.getByLabel('New password', { exact: true }).fill('Fake-e2e-first-pw-2');
  await page.getByLabel('Confirm new password').fill('Fake-e2e-first-pw-2');
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.waitForURL((url) => url.pathname === '/workers');
  await expect(page.getByRole('heading', { name: 'All Workers', level: 1 })).toBeVisible();
});

test('logout returns to /login', async ({ page }) => {
  await login(page, 'hr', '/workers');
  await page.getByRole('button', { name: 'Logout' }).click();
  await page.waitForURL((u) => u.pathname === '/login');
  // The session is really gone: a protected page goes back to the sign-in screen.
  await page.goto('/workers');
  await page.waitForURL((u) => u.pathname === '/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('reload keeps the session', async ({ page }) => {
  await login(page, 'viewer', '/workers');
  await expect(page.getByRole('heading', { name: 'All Workers', level: 1 })).toBeVisible();
  const refresh = page.waitForResponse(isRefreshResponse);
  await page.reload();
  expect((await refresh).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'All Workers', level: 1 })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/workers');
});

test('reload immediately after login keeps the session', async ({ browser }) => {
  for (let i = 0; i < 5; i += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, 'finance', '/finance');
    const refresh = page.waitForResponse(isRefreshResponse);
    await page.reload();
    expect((await refresh).status(), `iteration ${i + 1}`).toBe(200);
    await expect(page.getByRole('heading', { name: 'Financial Management', level: 1 })).toBeVisible();
    expect(new URL(page.url()).pathname, `iteration ${i + 1}`).toBe('/finance');
    await context.close();
  }
});

test('two tabs reloaded at the same time both stay logged in', async ({ context }) => {
  const one = await context.newPage();
  await login(one, 'admin', '/workers');
  const two = await context.newPage();
  await two.goto('/finance');
  await expect(two.getByRole('heading', { name: 'Financial Management', level: 1 })).toBeVisible();

  const refreshes = [];
  for (const p of [one, two]) p.on('response', (r) => { if (isRefreshResponse(r)) refreshes.push(r.status()); });
  await Promise.all([one.reload(), two.reload()]);

  await expect(one.getByRole('heading', { name: 'All Workers', level: 1 })).toBeVisible();
  await expect(two.getByRole('heading', { name: 'Financial Management', level: 1 })).toBeVisible();
  expect(new URL(one.url()).pathname).toBe('/workers');
  expect(new URL(two.url()).pathname).toBe('/finance');
  // One or two refresh requests, never more: the tabs take the Web Lock in turn, and a tab that waited may reuse the
  // result the other tab broadcast (lib/api.js), so it sends no request of its own. Measured: 1 or 2 across runs.
  expect(refreshes.length).toBeGreaterThanOrEqual(1);
  expect(refreshes.length).toBeLessThanOrEqual(2);
  expect(refreshes.every((s) => s === 200), `refresh statuses ${refreshes}`).toBe(true);

  // Both tabs can still use the API afterwards (no hidden sign-out after the rotation).
  await one.getByRole('link', { name: 'Payment History' }).click();
  await expect(one.getByRole('heading', { name: 'Payment History', level: 1 })).toBeVisible();
  await two.reload();
  await expect(two.getByRole('heading', { name: 'Financial Management', level: 1 })).toBeVisible();
});

test('an expired access token is refreshed transparently mid-form', async ({ page, context }) => {
  // Every /api/v1 call goes to the second backend, whose access tokens live 5 s (see playwright.config.mjs).
  await context.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    url.port = '4101';
    await route.fulfill({ response: await route.fetch({ url: url.toString() }) });
  });
  await login(page, 'finance', '/worker/W05');
  const before = await paymentCount('W05');
  await page.getByRole('button', { name: 'Record payment' }).click();
  const d = dialog(page);
  await d.locator('#f-amount').fill('1500');
  await d.locator('#f-reference').fill('TTL-KEEP-1');
  await d.locator('#f-note').fill('typed before the token expired');

  await page.waitForTimeout(6_500); // the access token is now expired

  const calls = [];
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.request().method() === 'POST' && (path === '/api/v1/payments' || path === '/api/v1/auth/refresh')) calls.push(`${path} ${r.status()}`);
  });
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toHaveCount(0);
  await expect(page).toHaveURL((u) => u.pathname === '/worker/W05');
  const row = page.locator('tr', { hasText: 'TTL-KEEP-1' });
  await expect(row).toContainText('SAR 1,500');
  await expect(row).toContainText('typed before the token expired');
  expect(calls).toEqual(['/api/v1/payments 401', '/api/v1/auth/refresh 200', '/api/v1/payments 201']);
  expect(await paymentCount('W05')).toBe(before + 1);
});
