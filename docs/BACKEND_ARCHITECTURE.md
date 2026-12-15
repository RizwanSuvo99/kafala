# Backend architecture

## Overview

```
Browser ──► Next.js (:3000, /api/v1/* rewrite) ──► NestJS (:4000, /api/v1) ──Prisma (adapter-pg)──► PostgreSQL 16 (127.0.0.1:5440)
```

- **Same origin.** The browser only talks to the Next.js origin. `next.config.mjs` rewrites `/api/v1/:path*` to
  `${API_ORIGIN}/api/v1/:path*` (default `http://localhost:4000`). So the refresh cookie is first-party and the CSP can
  use `connect-src 'self'`. In production, Nginx routes `/api/v1` straight to Nest (see `DEPLOYMENT_GUIDE.md`).
- **Backend** (`backend/`): NestJS 12, TypeScript, ESM. It is an independent npm project. Business logic lives in
  services; controllers stay thin.
- **Frontend** (repo root): Next.js 16 App Router, JavaScript and Tailwind 4. Pages fetch what they show through
  `lib/api.js` / `lib/useApi.js`. Lists are paginated, searched and sorted on the server. Excel and PDF exports are still
  generated in the browser, from `GET /reports/export-data`.

## Versions (as installed)

| Package | Version |
|---|---|
| Node.js / npm | 22.22 / 10.9 |
| PostgreSQL (Docker `postgres:16-alpine`) | 16 |
| @nestjs/core, common, platform-express | 12.6.3 |
| @nestjs/swagger / jwt / config / throttler | 12.1.3 / 12.0.5 / 12.1.1 / 6.8.0 |
| prisma, @prisma/client, @prisma/adapter-pg | 7.10.1 (pinned `~7.10.1`; npm `latest` is an 8.0 RC) |
| pg | 8.23.1 |
| express | 5.3.0 |
| argon2 | 0.45.3 |
| class-validator / class-transformer | 0.15.1 / 0.5.1 |
| helmet / cookie-parser / nodemailer | 9.0.0 / 1.4.7 / 10.6.7 |
| TypeScript / Vitest (backend) | 6.0.3 / 4.1.12 |
| next / react | 16.5.1 / 19.3.1 |
| Vitest (web) / Playwright / Tailwind | 5.1.2 / 1.66.0 / 4.3.5 |

## Modules (`backend/src`)

| Module | Responsibility |
|---|---|
| `config/env.ts` | Validated environment (class-validator). The app refuses to boot on an invalid value. |
| `database/` | `PrismaService` (PrismaClient + `PrismaPg` adapter, `tx()` helper for interactive transactions); company and sample data used by the seed and sample reset. |
| `common/` | Envelope helpers (`ok`, `paginated`), `ListQueryDto` + `parseSort`, the exception filter, the request-log interceptor, decorators (`@Public`, `@RequirePermissions`, `@CurrentUser`, rate-limit markers), guards, `enums.ts` (wire ⇄ Prisma enum maps), `dates.ts` (`todayIn`, date-only parsing), `clock.ts` (injectable clock for tests), `like.ts` (LIKE escaping), `image.ts` (magic-byte sniffing), shared worker validators. |
| `auth/` | Login, refresh rotation, logout, logout-all, change password, forgot/reset password, `JwtAuthGuard`, `PasswordService` (Argon2id), `TokenService` (refresh tokens + grace cache), mailer (SMTP; console in development; disabled in production without SMTP). |
| `roles/` | Permission keys and role grants (`permissions.ts`), `PermissionsGuard`, `GET /roles`. |
| `users/` | User administration (Admin). |
| `audit/` | `AuditService.record(tx, …)` (same transaction as the change), `GET /audit`, recent-activity scopes. |
| `company/`, `settings/`, `nationalities/` | Single-row company profile and app settings; nationality reference list. |
| `finance/` | `computePlan()` (pure installment maths in integer halalas) and `PlanService` (plan for one worker or many). |
| `workers/` | Worker CRUD, archive/restore, amount update, activity, photos (bytea, served with auth). |
| `payments/`, `expenses/` | Ledger with row locks, idempotency, void and soft delete. |
| `dashboard/`, `reports/` | SQL aggregates; export data for client-side Excel/PDF. |
| `admin/` | v2 backup download, import (v1 and v2) into an empty database, sample reset. |
| `health/` | `GET /health` (database ping). |

## Request pipeline

Configured once in `app.setup.ts` (shared by `main.ts` and the e2e harness, so tests run the real pipeline):

1. `trust proxy` = `TRUST_PROXY` hop count (0 = off).
2. Global prefix `api`, URI versioning `v1` → every route is `/api/v1/...`.
3. `helmet()`, `cookie-parser`.
4. Route-specific body parsers:
   - `PUT /workers/:id/photo`: raw JPEG/PNG/WebP, up to 150 KB;
   - `POST /admin/import`: JSON up to 20 MB, parsed only after the Bearer token verifies (anonymous callers get 401 before
     the body is read).
5. CORS allow-list from `CORS_ORIGINS`, with credentials.
6. Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`). Errors become
   `400 { message: 'Please correct the highlighted fields.', fields: { field: message } }`.
7. Global guards, in order:
   - `ThrottlerGuard`;
   - `JwtAuthGuard` (skipped by `@Public()`);
   - `PermissionsGuard`. Every permission named by `@RequirePermissions()` on the class and the handler is required.
8. `RequestLogInterceptor` logs method, path, status, duration and user id. It never logs bodies.
9. `AllExceptionsFilter` renders `{ error: { status, code, message, fields?, problems? } }`. Stack traces are never sent.
   Prisma `P2002` and Postgres `23505` become `409` with the field (`iqama`, `passport`, `email`); `P2025` becomes `404`.
10. Swagger UI at `/api/docs`, unless `NODE_ENV=production` and `SWAGGER` is not `true`.

**Rate limits** (per client IP, 60 s windows):

| Throttler | Limit | Applies to |
|---|---|---|
| `default` | `THROTTLE_LIMIT` (100) | every route except `POST /auth/refresh` |
| `auth` | `LOGIN_THROTTLE_LIMIT` (5) | login, change-password, forgot-password, reset-password |
| `refresh` | 3 × `THROTTLE_LIMIT` (300) | `POST /auth/refresh` only |

## Conventions

- **Wire format.** JSON in camelCase, using the enum strings the frontend already used: `'Bank transfer'`,
  `'Government fee'`, `'Active'`, and so on. Prisma enum identifiers cannot contain spaces, so the two-way map lives in
  one file, `common/enums.ts`.
- **Dates** are `YYYY-MM-DD` strings stored as Postgres `date`. "Today" is computed in `APP_TIMEZONE` (Asia/Riyadh).
  Timestamps (`createdAt`, `voidedAt`, audit `at`) are ISO-8601 UTC.
- **Money** is `numeric(12,2)` and a JSON number in SAR. Plan maths runs in integer halalas. Comparisons use
  `Prisma.Decimal`.
- **Envelope.** Success is `{ data, meta? }`. Lists return `meta: { page, pageSize, total, sort }`, and payments and
  expenses add `totalAmount`.
- **Codes.** Workers `W01…W99, W100…`, payments `P000001…`, expenses `X000001…`. They come from Postgres sequences
  through `next_code()`, so a code is never reused. Routes accept a uuid or a code (`:idOrCode`).
- **Transactions and audit.** Every state-changing service call runs in one interactive transaction and writes its
  `audit_log` row in it. Payment and amount writes lock the worker row (`SELECT … FOR UPDATE`) and re-check the balance
  under the lock. Inside a transaction, queries run one at a time: Prisma loads `include` relations in parallel, and
  they would queue on the transaction's single pg connection, which pg 9 deprecates. So transactional reads load
  relations explicitly.
- **No hard deletes of financial history.** Workers are archived, payments are voided and expenses are soft-deleted.

## Configuration (`backend/.env`)

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | (required) | `postgresql://kafala_app:…@127.0.0.1:5440/kafala` |
| `TEST_DATABASE_URL` | – | `kafala_test`. Used by `npm run test:e2e`; Playwright derives `kafala_e2e` from it. |
| `SHADOW_DATABASE_URL` | – | `kafala_shadow`, for `prisma migrate dev` (the role has no CREATEDB) |
| `JWT_ACCESS_SECRET` | (required, ≥ 32 chars; ≥ 64 and no `CHANGE_ME` in production) | HS256 signing key |
| `JWT_ACCESS_TTL` | `15m` | access token lifetime |
| `REFRESH_COOKIE_SECURE` | (required) | must be `true` in production (HTTPS); the API refuses to start otherwise |
| `CORS_ORIGINS` | (required) | comma-separated |
| `APP_TIMEZONE` | `Asia/Riyadh` | must be a valid IANA zone |
| `ALLOW_SAMPLE_RESET` | (required) | sample reset also needs `NODE_ENV` ≠ `production` |
| `PORT` | `4000` | |
| `HOST` | `127.0.0.1` in production, else every interface | interface the API listens on |
| `THROTTLE_LIMIT` / `LOGIN_THROTTLE_LIMIT` | `100` / `5` | per minute |
| `TRUST_PROXY` | `0` | hop count, e.g. `1` behind one Nginx; never `true` |
| `APP_URL` | `http://localhost:3000` | base of password-reset links; must be `https://` in production |
| `SMTP_URL` / `MAIL_FROM` | unset / `Kafala <no-reply@localhost>` | without SMTP: development logs the reset link; production sends nothing and logs no link |
| `NODE_ENV` | – | `production` disables Swagger (unless `SWAGGER=true`) and sample reset |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_NAME` | – | read only by `npm run db:seed` |

Root `.env` holds the Docker values (`POSTGRES_PASSWORD`, `KAFALA_APP_PASSWORD`, and optionally `KAFALA_DB_CONTAINER`,
`KAFALA_DB_PORT`, `KAFALA_DB_VOLUME`, `COMPOSE_PROJECT_NAME`). Root `.env.local` holds `API_ORIGIN` for Next.js.

## Frontend integration

- `lib/api.js`:
  - keeps the access token in memory only and sends `Authorization: Bearer`;
  - on a 401, refreshes once and retries once;
  - serialises refreshes across tabs with `navigator.locks` (`kafala-refresh`) and shares the result through
    `BroadcastChannel('kafala-auth')`;
  - converts the error envelope to an `ApiError` with `fields`.
- `components/StoreProvider.jsx`:
  - restores the session on page load via `/auth/refresh`;
  - holds the user, permissions, `can()`, language, company, settings and nationalities.
- `components/Shell.jsx`:
  - the auth gate: public `/login`, `/forgot-password` and `/reset-password`;
  - a forced redirect to `/account` while `mustChangePassword` is set;
  - navigation filtered by permission.
- `proxy.js` (Next 16's replacement for middleware) sets a per-request nonce CSP: `script-src 'self' 'nonce-…' 'strict-dynamic'`,
  `img-src 'self' data: blob:`, `connect-src 'self'`.
- `lib/permissions.js` mirrors the backend permission keys. The frontend only hides controls; the backend enforces every
  permission.

## Tests

Backend unit and e2e tests use Vitest (the Nest 12 scaffold default), not Jest. E2e tests run the real app via
supertest against `kafala_test`. `test/helpers/routes.ts` lists all 48 routes, and the RBAC matrix test fails if the
router has a route that is not listed there. See `TESTING_REPORT.md`.
