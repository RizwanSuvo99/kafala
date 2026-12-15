import { expect } from '@playwright/test';
import { USERS } from './users.js';

export { USERS };

const isPost = (path) => (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/v1${path}`;
export const isLoginResponse = isPost('/auth/login');
export const isRefreshResponse = isPost('/auth/refresh');

/**
 * Signs in through the UI and waits until the app is on `target`.
 * Waits for the /auth/login response first (so the refresh cookie is stored), then for the exact pathname:
 * a regex would also match the login page itself (/login?next=/target) and return too early.
 * Returns the access token from the login response.
 */
export async function login(page, who, target = '/') {
  const user = typeof who === 'string' ? USERS[who] : who;
  await page.goto(target === '/' ? '/login' : `/login?${new URLSearchParams({ next: target })}`);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  const response = page.waitForResponse(isLoginResponse);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const res = await response;
  expect(res.status()).toBe(200);
  const body = await res.json();
  await page.waitForURL((u) => u.pathname === target);
  return body.data.accessToken;
}

/** The open <dialog>. */
export const dialog = (page) => page.locator('dialog[open]');

/** The value shown under a label in the profile's Financial Management card, e.g. 'Remaining balance'. */
export async function profileFigure(page, label) {
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Financial Management' }) });
  const text = await card.locator('dl > div', { has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd').innerText();
  return sar(text);
}

/** A figure from the dashboard's first KPI note, e.g. dashboardNote(page, 'Paid in period') -> 84000. */
export async function dashboardNote(page, label) {
  const note = page.getByText(`${label}: SAR`);
  await expect(note).toBeVisible();
  const m = new RegExp(`${label}: SAR ([\\d,.]+)`).exec(await note.innerText());
  return sar(m[1]);
}

/** 'SAR 39,000' -> 39000 */
export const sar = (text) => Number(String(text).replace(/[^\d.-]/g, ''));

/** Fills every required field of the Add/Edit worker form. `iqama` and `passport` must be unique unless testing that. */
export async function fillWorkerForm(page, { name = 'E2E New Worker', iqama = '2999000001', passport = 'E2E12345', amount } = {}) {
  const d = dialog(page);
  await d.locator('#f-name').fill(name);
  await d.locator('#f-age').fill('30');
  await d.locator('#f-passport').fill(passport);
  await d.locator('#f-iqama').fill(iqama);
  await d.locator('#f-iqamaExpiry').fill('2028-01-15');
  await d.locator('#f-mobile').fill('+966512345678');
  await d.locator('#f-location').fill('Riyadh');
  await d.locator('#f-homeAddress').fill('E2E address');
  await d.locator('#f-employer').fill('E2E Employer');
  await d.locator('#f-jobTitle').fill('Tester');
  await d.locator('#f-contractStart').fill('2026-01-01');
  await d.locator('#f-contractExpiry').fill('2028-01-01');
  if (amount != null) await d.locator('#f-amount').fill(String(amount));
}
