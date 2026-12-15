// Resolves the kafala_e2e connection string without printing it.
// Order: E2E_DATABASE_URL, else TEST_DATABASE_URL from backend/.env with the database name swapped to kafala_e2e.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const BACKEND = resolve(ROOT, 'backend');

/** backend/.env as an object ({} when the file is missing). */
export function backendEnv() {
  try { return parseEnv(readFileSync(resolve(BACKEND, '.env'), 'utf8')); } catch { return {}; }
}

export function e2eDatabaseUrl() {
  let url = process.env.E2E_DATABASE_URL;
  if (!url) {
    const test = process.env.TEST_DATABASE_URL || backendEnv().TEST_DATABASE_URL;
    if (!test) throw new Error('Set E2E_DATABASE_URL, or TEST_DATABASE_URL in backend/.env, to run the Playwright suite.');
    const u = new URL(test);
    u.pathname = '/kafala_e2e';
    url = u.toString();
  }
  // Never run against anything but the Playwright database.
  if (new URL(url).pathname !== '/kafala_e2e') throw new Error('The Playwright suite only runs against the kafala_e2e database.');
  return url;
}

/** A throwaway signing key used only by the e2e backends (never the dev or production secret). */
export const E2E_JWT_SECRET = 'e2e-only-fake-jwt-signing-key-0123456789abcdef';
