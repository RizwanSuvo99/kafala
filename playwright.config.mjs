// Playwright end-to-end suite (Task 34). Runs the real stack against the throwaway kafala_e2e database:
//   - NestJS on :4100 (normal 15 min access tokens), built first so dist/ matches the source;
//   - a second NestJS on :4101 with a 5 s access-token TTL, used only by the token-expiry test (it routes the
//     page's /api/v1 calls there), so the short TTL cannot make any other test flaky;
//   - `next dev` on :3100, whose /api/v1 rewrite points at :4100 (API_ORIGIN is read at start time).
// Never the dev database: e2eDatabaseUrl() refuses any database other than kafala_e2e.
import { defineConfig, devices } from '@playwright/test';
import { E2E_JWT_SECRET, e2eDatabaseUrl } from './e2e/support/env.js';

const WEB = 'http://localhost:3100';

const backendEnv = (port, extra = {}) => ({
  DATABASE_URL: e2eDatabaseUrl(),
  JWT_ACCESS_SECRET: E2E_JWT_SECRET,
  CORS_ORIGINS: WEB,
  APP_URL: WEB,
  APP_TIMEZONE: 'Asia/Riyadh',
  ALLOW_SAMPLE_RESET: 'true',
  REFRESH_COOKIE_SECURE: 'false',
  NODE_ENV: 'test',
  PORT: String(port),
  // The suite signs in dozens of times from one address; production defaults (5 and 100 per minute) are unchanged.
  LOGIN_THROTTLE_LIMIT: '1000',
  THROTTLE_LIMIT: '10000',
  ...extra,
});

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.js',
  // One shared database: specs run one at a time, and each spec file reseeds it in beforeAll.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './e2e/global-setup.js',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: WEB,
    timezoneId: 'America/Los_Angeles', // Review Focus 3: a browser far from Asia/Riyadh
    locale: 'en-US',
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      cwd: 'backend',
      command: 'npm run build && node dist/main.js',
      url: 'http://localhost:4100/api/v1/health',
      env: backendEnv(4100),
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // Runs the dist/ that the 'api' server just built (Playwright starts web servers one after another, in this
      // order). It does not rebuild: nest build empties dist/ (deleteOutDir) under the running :4100 process.
      // check-dist.mjs fails clearly instead of starting a stale or missing build (e.g. if 'api' is reordered or reused).
      name: 'api-short-ttl',
      cwd: 'backend',
      command: 'node ../e2e/support/check-dist.mjs && node dist/main.js',
      url: 'http://localhost:4101/api/v1/health',
      env: backendEnv(4101, { JWT_ACCESS_TTL: '5s' }),
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'web',
      command: 'npx next dev -p 3100',
      url: `${WEB}/login`,
      env: { API_ORIGIN: 'http://localhost:4100', NEXT_TELEMETRY_DISABLED: '1' },
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
