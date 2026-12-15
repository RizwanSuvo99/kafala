# Testing Report

Last updated: 2026-12-15 (final review fixes, branch `feat/fullstack`).

## Suite counts

| Suite | Command | Database | Result |
|---|---|---|---|
| Backend unit (Vitest) | `cd backend && npm test` | none | 81 passed (15 files) |
| Backend e2e (Vitest + supertest) | `cd backend && npm run test:e2e` | `kafala_test` | 412 passed (20 files) |
| Frontend node tests | `npm test` (first half: `node --test tests/*.test.js`) | none | 4 passed |
| Frontend unit/component (Vitest + jsdom) | `npm test` (second half: `vitest run`) | none | 245 passed (24 files) |
| End-to-end (Playwright, Chromium) | `npm run test:e2e` | `kafala_e2e` | 30 passed (9 spec files) |

Playwright HTML report: `playwright-report/index.html` (git-ignored; open with `npx playwright show-report`).
Failure traces and screenshots go to `test-results/` (git-ignored).

## Running everything: `npm run test:all`

`test:all` runs the four suites one after another and stops at the first failure:

1. `npm --prefix backend test`;
2. `npm --prefix backend run test:e2e`;
3. `npm test`;
4. `npm run test:e2e`.

The suites cannot collide:

- Backend e2e uses `kafala_test` in-process through supertest, so it opens no ports.
- Playwright uses `kafala_e2e` on ports 3100, 4100 and 4101.
- Nothing touches the dev database `kafala`, or ports 3000/4000.

Stop `npm run dev:all` first, because Next 16 allows one `next dev` per project directory.

Final run (final review fixes, 2026-12-15): exit code 0.

```
backend unit      Test Files  15 passed (15)   Tests  81 passed (81)    Duration 3.27s
backend e2e       Test Files  20 passed (20)   Tests  412 passed (412)  Duration 154.16s
frontend node     # pass 4   # fail 0
frontend vitest   Test Files  24 passed (24)   Tests  245 passed (245)  Duration 8.36s
playwright        30 passed (1.7m)
```

New tests from the final review: `mailer.spec.ts` (no log line contains `token=` in production without SMTP),
production env checks in `common.spec.ts`, `settings.service.spec.ts` (`resetEmailEnabled`, `hasSampleData`),
`archived-scope.e2e-spec.ts` (archived workers' payments/expenses: lists, totals vs dashboard/reports, Admin
`workerId` exception, 404 by id, void 409, restore), sample-reset lock order (reproduces the old deadlock), 413/400
body errors and the query-free request log (`health.e2e-spec.ts`), empty `PATCH /company`, `GET /settings`
`hasSampleData`, public `GET /auth/forgot-password`, the RBAC matrix `< 500` check, the forgot-password page message and
the app-wide sample banner (frontend). Playwright toast assertions now filter `role=status` by text, because Next's
dev "Rendering..." indicator is also a `role=status` element (one run failed on that strict-mode clash).

Previous run (Task 35, after the pg@9 fix): exit code 0.

```
backend unit      Test Files  14 passed (14)   Tests  69 passed (69)    Duration 2.32s
backend e2e       Test Files  19 passed (19)   Tests  398 passed (398)  Duration 105.29s
frontend node     # pass 4   # fail 0
frontend vitest   Test Files  24 passed (24)   Tests  240 passed (240)  Duration 13.05s
playwright        30 passed (2.2m)
```

The pg deprecation warning ("Calling client.query() when the client is already executing a query…") no longer
appears. Task 35 checked this with a `pg` `Client.query` probe loaded via `NODE_OPTIONS=--require …` during the full backend
e2e run. It recorded 0 overlapping queries; before the fix, it saw them on every payment write and on worker reloads
inside transactions.

## Playwright suite

`playwright.config.mjs` starts three servers and stops them when the run ends:

| Server | Port | Notes |
|---|---|---|
| NestJS (`npm run build && node dist/main.js`) | 4100 | `DATABASE_URL` = `kafala_e2e`, `ALLOW_SAMPLE_RESET=true`, `LOGIN_THROTTLE_LIMIT=1000`, `THROTTLE_LIMIT=10000` (production defaults unchanged), throwaway JWT secret |
| NestJS, short TTL (`node dist/main.js`) | 4101 | Same, plus `JWT_ACCESS_TTL=5s`. Used only by the token-expiry test. Runs the dist/ that the :4100 server just built; `e2e/support/check-dist.mjs` stops it with a clear message if dist/ is missing or older than backend/src |
| `next dev -p 3100` | 3100 | `API_ORIGIN=http://localhost:4100` |

- Prerequisites:
  - Ports 3100, 4100 and 4101 must be free (`reuseExistingServer: false`).
  - No other `next dev` may be running from this project directory: Next 16 locks the shared `.next/` directory, so only one `next dev` can run per project.
- Both e2e backends run with cwd `backend/`, so Nest's ConfigModule also loads `backend/.env`. Every key the config sets above wins. Keys it does not set (e.g. `SMTP_URL`, `SWAGGER`, `TRUST_PROXY`, `SEED_*`) come from `backend/.env` if present there.
- The `kafala_e2e` URL comes from `E2E_DATABASE_URL`, or from `TEST_DATABASE_URL` in `backend/.env` with the database name swapped. Anything other than `kafala_e2e` is refused.
- `e2e/global-setup.js` runs `prisma migrate deploy` and `e2e/support/seed-e2e.ts`. The seed uses the guarded `resetDb()` from `backend/test/helpers/db.ts`, then `seedReference`, `seedSample`, and one user per role (`*@e2e.test`, fake test passwords in `e2e/support/users.js`, no forced change), plus `firstlogin@e2e.test`, who must change the password.
- Every spec file reseeds in `beforeAll`. Specs run one at a time (`workers: 1`).
- The browser runs in `America/Los_Angeles` (Review Focus 3).
- The token-expiry test routes the page's `/api/v1` calls to the 5 s backend (`context.route` + `route.fetch`). No other test sees the short TTL.
- The "import into an empty database" test empties `workers`, `payments`, `expenses` and `worker_photos` directly with `pg` from the test process. No test-only endpoint exists.

| Spec | Tests |
|---|---|
| auth | login → dashboard; wrong password message; `firstlogin` forced to change the password; logout → `/login`; reload keeps the session; reload immediately after login keeps the session (5 iterations, refresh 200 each); two tabs reloaded at once both stay signed in (RF1); expired access token refreshed transparently mid-form: `POST /payments 401` → `/auth/refresh 200` → `POST /payments 201`, typed values saved, exactly one payment (RF5) |
| roles | viewer sees no action buttons on `/workers`, `/finance`, `/worker/W01`; HR adds a worker (amount read-only); Finance records a payment, no "Edit worker"; viewer token `POST /api/v1/payments` → 403 |
| workers | search `2000000003` → W03; pagination to page 2; add → `/worker/W21`; duplicate Iqama field error (409, focused, values kept); archive then restore as Admin |
| finance | 6000 on W03: remaining −6000, dashboard "Company-paid to date" +6000 (that note on the first KPI card is the dashboard's "Paid" figure: all non-voided payments); double-click Save → one payment, one Idempotency-Key (RF2); void with reason restores the balance; edit a payment's amount |
| expenses | HR adds (worker picker) → Finance edits to Paid → Finance deletes (soft delete checked in the DB) |
| dashboard | date range changes "Paid in period" (84,000 for 1–10 Dec, 66,000 for Nov); Iqama alerts list W14 first |
| reports | Excel `workforce-report-<date>.xlsx` (zip) and PDF `workers-<date>.pdf` (`%PDF`), non-zero size |
| admin | backup download (`backup-<Riyadh date>.json`, v2, 20 workers / 41 payments, no users); sample reset; import refused (409 message) on a non-empty database; import into an emptied database (20/41/5) |
| i18n | switch to Arabic → `dir=rtl` → server field error for a duplicate Iqama shown in Arabic under the field (RF4); language persists to the next sign-in |

## Runs (2026-12-15)

| Run | Scope | Result |
|---|---|---|
| 1 | full suite | 30 passed (1.7 min) |
| 2 | full suite | 30 passed (1.8 min) |
| 3 | auth + finance + roles, `--repeat-each=3` | 48 passed (2.6 min) |
| 4 | full suite | 30 passed (1.8 min) |
| 5 | full suite after the review tightening (HTML report kept) | 30 passed (1.8 min) |
| 6 | full suite inside `npm run test:all` (Task 35, after the pg@9 fix) | 30 passed (2.2 min) |
| 7 | full suite inside `npm run test:all` (final review fixes) | 29 passed, 1 failed: strict-mode clash of `getByRole('status')` with Next's dev indicator |
| 8 | workers + admin + expenses, `--repeat-each=2`, after the locator fix | 20 passed (1.9 min) |
| 9 | full suite inside `npm run test:all` (final review fixes) | 30 passed (1.7 min) |

Apart from run 7 (fixed by a stricter locator), no flaky tests were seen in these runs.
