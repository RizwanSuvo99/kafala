# Design: Kafala & Workforce Dashboard: Full-Stack Conversion

Date: 2026-12-15 · Status: draft for approval · Source analysis: `PROJECT_DISCOVERY_REPORT.md`

## 1. Intent and why

The existing app is a polished, browser-only Next.js 16 / React 19 dashboard. It keeps worker, Iqama, Kafala-status and
company-paid installment records for one Saudi employer, ABDULBASIT MOHAMMED AL QASSEM Factory For Industry. All data
lives in one browser's `localStorage`. There are no logins and no shared data, and real personal data (passport, Iqama,
mobile, photo) cannot be stored safely. The owner wants a real multi-user product: data in PostgreSQL, a NestJS API, logins
with roles, and server-enforced rules. Every existing page, workflow, calculation, export and the bilingual (EN/AR, RTL)
look and feel must keep working.

Success means that a staff member logs in, sees the same screens as today, and every figure, list, form, export and alert
is backed by PostgreSQL. Each role can do only what the matrix in §6 allows, the backend enforces it, and automated tests
prove it end to end.

## 2. Goals, non-goals, anti-goals

**Goals**
- A NestJS + TypeScript + Prisma backend on PostgreSQL 16, REST under `/api/v1`, with Swagger docs.
- JWT access tokens + rotating refresh tokens, Argon2id password hashing, RBAC with the roles Admin, HR, Finance and Viewer.
- Every current feature works against the API (inventory in `PROJECT_DISCOVERY_REPORT.md` §6 and §14).
- Gaps closed where the backend makes them natural: server-side search (name, ID, Iqama, passport), sorting,
  pagination, editing payments and expenses, archive instead of hard delete, audit log, recent activity, dashboard
  date range, deep validation of restored backups, and the 4 missing Arabic strings.
- Tests: backend unit + integration (real Postgres test DB), frontend unit/component, Playwright end to end.
- Docs: the 9 documents listed in §13.

**Non-goals (this phase)**
- Government integrations (Muqeem, Qiwa, Absher, GOSI, Mudad). The app keeps its disclaimer that it does not carry out or
  confirm a Kafala transfer.
- Document uploads (passport, Iqama or contract scans), payroll, multi-company tenancy, email/SMS reminders, Arabic-font
  PDFs, editable role/permission matrix in the UI.
- Real money movement. "Record payment" stays a ledger entry.

**Anti-goals (a failure even if it works)**
- A redesigned or "generic admin template" UI. Pages keep their current markup, palette, typography and copy.
- Frontend-only permission checks.
- Financial history that can silently disappear (hard deletes of payments).
- Touching the other Docker containers on this machine (`ecommerce-postgres` on 5432, `nba_postgres` on 5435, redis,
  mongo, freeswitch) or anything outside this project.
- Fake integrations: no endpoint that returns canned data.

## 3. Constraints

- Machine: Linux, Node 22, Docker available, **no passwordless sudo**, no native PostgreSQL.
- **Database:** a dedicated container `kafala-postgres` (postgres:16-alpine) published on **`127.0.0.1:5440` only**,
  defined in `docker-compose.yml` at the repo root with a named volume. It holds two databases: `kafala` (dev) and
  `kafala_test` (automated tests). The runtime role `kafala_app` owns them and is not a superuser. The container's
  superuser password lives only in a git-ignored `.env`.
- Frontend stays at the repo root (Next.js 16.5.1, App Router, JavaScript, Tailwind 4) and is not converted to
  TypeScript. `AGENTS.md`: read `node_modules/next/dist/docs/` before touching Next APIs (rewrites, env, etc.).
- The backend lives in `backend/` as an independent npm project.
- Versions: current stable, mutually compatible. Resolved at implementation time; the npm `latest` tag of `prisma` is
  currently a release candidate (8.0.0-rc), so pin the latest **stable** Prisma 7.x together with `@prisma/client`
  of the same version. NestJS 12.x.
- No credentials committed; `.env.example` files without secrets.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Keep `StoreProvider` as a whole-database cache, loaded from the API after login | Smallest frontend diff, but no real pagination/search, every role downloads every record, and it slows down as data grows | Rejected |
| **B** | **Per-page API endpoints**: each page fetches what it shows; lists are paginated, searched and sorted server-side; dashboard and reports use aggregate endpoints; installment maths lives on the server | Moderate frontend change (data-loading lines only), meets the scale, pagination and security requirements | **Chosen by the owner** |
| C | Convert pages to Next.js server components fetching on the server | Rewrites most pages and the architecture; contradicts "don't rewrite the frontend" | Rejected |

## 5. Architecture

```
Browser ── Next.js (port 3000) ──rewrite /api/v1/* ──► NestJS (port 4000, /api/v1) ──Prisma──► Postgres 127.0.0.1:5440
```

- **Same-origin via Next rewrite.** `next.config.mjs` rewrites `/api/v1/:path*` to `${API_ORIGIN}/api/v1/:path*`
  (`API_ORIGIN` env, default `http://localhost:4000`). The browser only talks to the Next origin, so the refresh cookie is
  first-party and CORS is not needed in normal use. The backend still sets a strict CORS allow-list (`CORS_ORIGINS` env)
  for direct access, e.g. Swagger UI.
- **Backend modules** (`backend/src/`): `auth`, `users`, `roles` (roles + permissions, read-only API), `company`,
  `settings`, `workers`, `payments`, `expenses`, `finance` (installment plan service, shared by others), `dashboard`,
  `reports`, `audit`, `admin` (backup/restore/sample-reset), `health`; `common/` (guards, decorators, filters,
  interceptors, pagination DTOs, validators); `config/`; `database/` (PrismaService). Business logic lives in services;
  controllers stay thin.
- **Frontend data layer.**
  - `StoreProvider` keeps language, `t()`, `money()` and toasts, and gains `session` (user, role, permissions)
    and `can(permission)`. It stops holding `db`.
  - New `lib/api.js` is a fetch wrapper. It keeps the access token in memory, attaches it as `Authorization: Bearer`, and
    on a 401 performs one refresh and retries. If the refresh fails it clears the session and redirects to
    `/login?next=…`. It maps network failures to a translated toast and converts the error envelope into field errors.
  - New `lib/useApi.js` is a small hook with `{data, error, loading, reload}` (no new data library).
  - Pages swap `db.*` reads for endpoint calls and add loading, error and empty states in the existing visual style.
- **Installment maths moves to the backend** (`finance` module, TypeScript port of `lib/finance.js`, in integer halalas,
  existing test cases ported). API responses include the computed `plan` so the frontend shows it without recomputing.
  The `AmountForm` live preview may keep using the client copy of `plan()` for instant feedback; the server is
  authoritative on save.
- **Exports**: Excel/PDF generation stays client-side with the existing libraries. They are fed by
  `GET /reports/export-data?nationality=` (permission `reports:export`), which returns workers + plans + payments +
  expenses for the selection.

## 6. Roles and permissions (agreed with the owner)

Permissions are rows in a `permissions` table, granted through a `role_permissions` join table (seeded, not editable in the UI this
phase). A `@RequirePermissions()` decorator + guard checks them on every protected endpoint, and the frontend hides or disables
controls with `can()`.

| Permission | Admin | HR | Finance | Viewer |
|---|---|---|---|---|
| `workers:read`, `payments:read`, `expenses:read`, `dashboard:read`, `reports:read`, `reports:export`, `company:read` | ✓ | ✓ | ✓ | ✓ |
| `workers:create`, `workers:update` (identity, Iqama, employment, Kafala status, photo) | ✓ | ✓ | – | – |
| `workers:archive`, `workers:restore` | ✓ | – | – | – |
| `workers:verify` (set record status "Verified by admin") | ✓ | – | – | – |
| `workers:update-amount` (Future Kafala amount) | ✓ | – | ✓ | – |
| `payments:create`, `payments:update`, `payments:void` | ✓ | – | ✓ | – |
| `expenses:create`, `expenses:update` | ✓ | ✓ | ✓ | – |
| `expenses:delete` | ✓ | – | ✓ | – |
| `users:manage`, `company:update`, `audit:read`, `admin:backup`, `admin:import`, `admin:sample-reset` | ✓ | – | – | – |

Notes:
- The worker form is split server-side: `PATCH /workers/:id` rejects `amount` changes without `workers:update-amount` and
  `record` changes without `workers:verify`. In the UI, HR sees those two fields read-only.
- Viewer sees every page read-only; action buttons are hidden.

## 7. Data model (PostgreSQL via Prisma)

All tables have `created_at` and `updated_at` (`timestamptz`). Money is `numeric(12,2)` and dates are `date`. The worker,
payment and expense tables carry `created_by_id` / `updated_by_id` FKs to `users`.

- **users**: `id uuid PK`, `email citext UNIQUE`, `full_name`, `password_hash`, `role_id FK→roles (RESTRICT)`,
  `status enum(ACTIVE, DISABLED)`, `language enum(en, ar) default en`, `must_change_password bool`,
  `failed_login_count int`, `locked_until timestamptz?`, `last_login_at?`, `token_version int` (incremented to
  invalidate all sessions).
- **roles** (`id`, `key UNIQUE` admin|hr|finance|viewer, `name`); **permissions** (`id`, `key UNIQUE`, `description`);
  **role_permissions** (`role_id`, `permission_id`, composite PK, both FKs CASCADE). This is the many-to-many.
- **refresh_tokens**: `id uuid`, `user_id FK CASCADE`, `family_id uuid`, `token_hash UNIQUE` (SHA-256 of the opaque
  token), `expires_at`, `revoked_at?`, `replaced_by_id?`, `user_agent`, `ip`. Index `(user_id)`, `(family_id)`.
- **password_reset_tokens**: `id`, `user_id FK CASCADE`, `token_hash UNIQUE`, `expires_at` (1 h), `used_at?`.
- **company_profile**: a single row with `name`, `legal_type`, `unified_number` (seeded with the 3 supplied values; editable by
  Admin; replaces `data/company.js`).
- **app_settings**: a single row with `installment_amount numeric default 6000`, `iqama_alert_days int default 90`
  (replaces the `MONTHLY` constant and the 90-day literal; read-only in the UI this phase, so they are not hard-coded).
- **nationalities**: `code char(2) PK` (BD, PK, IN), `label`, `adjective`, `slug UNIQUE`, `sort_order`. This drives the nav
  links, filters and charts; flags stay as frontend assets keyed by code.
- **workers**: `id uuid PK`, `code text UNIQUE` (`W01`…, generated from a Postgres sequence, so IDs are **never reused**),
  `name`, `nationality_code FK→nationalities RESTRICT`, `age smallint CHECK 18–65`, `gender enum`, `passport` (stored
  uppercase), `iqama char(10) CHECK ~ '^2\d{9}$'`, `iqama_expiry date`, `mobile CHECK ~ '^\+9665\d{8}$'`, `location`,
  `home_address`, `employer`, `previous_employer?`, `home_employer?`, `job_title`,
  `employment_status enum(Active, Pending, Expired)`, `kafala_status enum(Active, Pending, Expired, Completed)`,
  `transfer_date date?` (CHECK required when Completed), `contract_start date`, `contract_expiry date` (CHECK >
  start), `amount numeric(12,2) CHECK 0–10,000,000`, `photo_url?`, `record_status enum(sample, entered, verified)`,
  `verified_by_id?`, `verified_at?`, `archived_at?`, `archived_by_id?`.
  **Partial unique indexes** (raw SQL in the migration): `passport` and `iqama` are unique `WHERE archived_at IS NULL`.
  Other indexes: `(nationality_code)`, `(kafala_status)`, `(iqama_expiry)`, trigram or lower() index on `name` for search.
  Employers stay free text, as the UI treats them; normalising them into an employer table is not needed by any
  workflow.
- **worker_photos**: `worker_id PK/FK CASCADE` (one-to-one), `mime`, `data bytea` (≤ 100 KB after the existing 240×240
  client resize), served by `GET /workers/:id/photo` with auth. This keeps base64 blobs out of list responses.
- **payments**: `id uuid`, `code UNIQUE` (sequence, `P000123`), `worker_id FK RESTRICT`, `amount numeric CHECK > 0`,
  `paid_on date`, `method enum(BankTransfer, SADAD, Cheque, Cash)`, `reference?`, `note?`, `idempotency_key UNIQUE?`,
  `voided_at?`, `voided_by_id?`, `void_reason?`. Index `(worker_id, paid_on)`, `(paid_on)`. Voided payments do not count
  towards paid or remaining.
- **expenses**: `id uuid`, `code UNIQUE`, `worker_id FK RESTRICT`, `category enum(GovernmentFee, IqamaRenewal,
  WorkPermit, MedicalInsurance, Other)`, `amount numeric CHECK > 0`, `incurred_on date`, `status enum(Paid, Planned)`,
  `note?`, `deleted_at?` (soft delete). Index `(worker_id)`, `(incurred_on)`.
- **audit_log**: `id bigserial`, `at timestamptz`, `actor_id FK SET NULL`, `action` (e.g. `worker.update`,
  `payment.void`, `auth.login_failed`), `entity_type`, `entity_id`, `summary`, `changes jsonb` (before/after of changed
  fields; never password hashes or tokens), `ip`. Append-only, written in the **same transaction** as the change. Index
  `(entity_type, entity_id)`, `(at)`.

**Business rules enforced server-side (in transactions)**
- **Record or edit a payment.** Lock the worker row with `SELECT … FOR UPDATE`, recompute paid from non-voided payments,
  and reject if the payment would exceed the remaining balance. A date in the future is rejected. Retrying with the same
  `Idempotency-Key` header returns the original payment instead of creating a duplicate.
- **Update amount.** The new amount may not be below the non-voided paid total, which is checked under the same lock.
- **Archive a worker** (replaces today's cascade delete). Archived workers are excluded from lists, totals, dashboard
  and reports; their payments and expenses are kept. Archiving frees the passport and Iqama unique slots. Admin can
  list archived workers and restore one, which fails with a field error if the passport or Iqama has been reused since.
- **Change Kafala status.** Setting the status to Completed requires a transfer date. Every change is audited with
  from/to values.
- **Verify a record.** Setting `record_status=verified` stamps `verified_by`/`verified_at`. Any later edit by a non-admin
  resets it to `entered`. *(Builder's call; documented.)*

## 8. API surface (prefix `/api/v1`)

Response envelope: `{ data, meta? }`. Lists return `meta: { page, pageSize, total, sort }`. Errors use
`{ error: { status, code, message, fields? } }`; `message` and field messages are the same English strings the
frontend dictionary translates, and stack traces are never exposed. Query standard: `page` (1-based),
`pageSize` (default 20, max 100), `sort=field` or `-field`, filters as named params, `q` for search.

- **auth**: `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`,
  `GET /auth/me`, `POST /auth/change-password`, `POST /auth/forgot-password`, `POST /auth/reset-password`.
- **users** (Admin): CRUD on `/users`, `POST /users/:id/reset-password-link`, `PATCH /users/:id/status`.
  `GET /roles` lists roles and permissions.
- **company**: `GET /company`, `PATCH /company`. **settings**: `GET /settings`. **nationalities**: `GET /nationalities`.
- **workers**: `GET /workers?q&nationality&kafalaStatus&employmentStatus&iqamaStatus&archived&sort&page&pageSize`
  returns items with a computed `plan` summary. `GET /workers/:id` (accepts uuid or code) returns the full worker + plan +
  schedule. `POST /workers`, `PATCH /workers/:id`, `PATCH /workers/:id/amount`, `POST /workers/:id/archive`,
  `POST /workers/:id/restore`. `PUT|DELETE /workers/:id/photo`, `GET /workers/:id/photo`.
  `GET /workers/:id/activity` returns audit entries for that worker.
- **payments**: `GET /payments?workerId&from&to&method&includeVoided&sort&page`, `POST /payments`,
  `PATCH /payments/:id`, `POST /payments/:id/void` (reason required).
- **expenses**: `GET /expenses?workerId&category&status&from&to&sort&page`, `POST`, `PATCH /expenses/:id`,
  `DELETE /expenses/:id` (soft).
- **dashboard**: `GET /dashboard?from&to` returns KPI cards, headcount tiles, nationality and status counts, progress by
  nationality, a monthly series (recorded months in range + 6 projected months), Iqama alerts and recent activity
  (scoped by role: HR sees worker events, Finance sees payment/expense events, Admin sees all, Viewer sees all
  non-auth events). All figures come from SQL aggregates.
- **reports**: `GET /reports/summary` (by nationality), `GET /reports/export-data?nationality=`.
- **audit** (Admin): `GET /audit?actor&entityType&from&to&page`.
- **admin**:
  - `GET /admin/backup` returns a versioned JSON (v2) of company, settings, workers (with photos as base64), payments
    and expenses. Users and secrets are never included.
  - `POST /admin/import` is an **import into an empty database only** (decided by the owner). It returns 409 if any
    worker, payment or expense rows exist, including archived or voided ones. It accepts v2 and **v1 browser backups**.
    Only sample data exists in v1 form today (confirmed by the owner), so the v1 mapper handles the documented v1
    shape and does not try to tolerate arbitrary malformed data.
  - **Import validation**: every record is deep-validated with the same DTO rules. If any record fails, the **whole file
    is rejected** with a report listing every problem (record, field, message), and nothing is written.
  - **Import write**: the import runs in one transaction and writes audit entries. Worker codes (`W01`…) are kept
    and the worker-code sequence is advanced past the highest imported code. Payments and expenses get new codes
    in the current format, with the old v1 id kept in `note` only when the note is empty. *(Builder's call.)*
  - `POST /admin/sample-reset` exists only when `ALLOW_SAMPLE_RESET=true` and `NODE_ENV!=='production'`. It wipes and
    reloads the sample data, as a dev/demo tool; otherwise it returns 403 and the UI hides the button.
  - **Disaster recovery** is not an app feature. It is handled by nightly `pg_dump` backups with documented restore
    steps (`DEPLOYMENT_GUIDE.md`).
- **health**: `GET /health` (DB ping). Swagger UI at `/api/docs` (disabled in production unless `SWAGGER=true`).

Cross-cutting: `helmet`, `@nestjs/throttler` (global 100 req/min/IP; login and forgot-password 5/min), global
`ValidationPipe` (whitelist, forbidNonWhitelisted, transform), a request-logging interceptor (method, path, status,
duration, user id; no bodies), an exception filter producing the envelope, and Prisma errors mapped (P2002 → 409 with
the field name).

## 9. Authentication details

- **Login**: email + password. Argon2id hashing. After 5 failures the account is locked for 15 min. A disabled user cannot
  log in.
- **Access token**: JWT (HS256, `JWT_ACCESS_SECRET`), 15 min. Claims: `sub`, `role`, `tv` (token_version). The guard checks
  that the user is active and that `tv` matches, so deactivating a user or "log out everywhere" takes effect within one
  request.
- **Refresh token**: a 256-bit opaque random value, stored only as a hash, valid 7 days. It is sent as an **httpOnly, SameSite=Strict
  cookie** (Secure in production) on path `/api/v1/auth`. Every refresh rotates it. Presenting an already-used token
  revokes the whole family (reuse detection). Logout revokes it and clears the cookie.
- **CSRF**: the only cookie-authenticated endpoints are `/auth/refresh` and `/auth/logout`. They require SameSite=Strict
  plus a custom header `X-Requested-With: kafala`. All other endpoints use the Bearer header, which is not CSRF-able.
- **Frontend storage**: the access token is kept in memory only. On page load the app calls `/auth/refresh` to restore the
  session.
- **Concurrent refresh (multiple tabs or parallel 401s)** *(builder's call)*: the frontend serializes refreshes across
  tabs with the Web Locks API (`navigator.locks.request('kafala-refresh')`) and shares the result. On the server, a
  token that was rotated **less than 10 seconds ago** and is presented again returns the same successor token instead
  of triggering family revocation. Reuse after that window still revokes the family. Unit and end-to-end tests cover
  both cases.
- **Password reset**: there is no email service yet *(ambiguity, documented)*. `forgot-password` always returns 200; if the
  user exists, it creates a single-use 1-hour token and passes the link to a `Mailer` interface whose dev
  implementation logs it to the server console (an SMTP implementation is behind env config, off by default). Admin can
  also generate a reset link for a user from the Users page and hand it over. Reset and change-password bump
  `token_version`.
- **First login**: seeded and admin-created users have `must_change_password=true`, and the frontend routes them to a change-password
  screen.
- **Seeding**: `npm run db:seed` creates roles, permissions, nationalities, company profile, settings, and the admin from
  `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` env vars. If the password is absent, a random one is generated and printed once.
  `npm run db:seed:sample` loads the current 20 sample workers, payments and expenses (labelled `sample`), ported from
  `data/seed.js`.

## 10. Frontend changes (UI preserved)

- **Existing routes keep their URLs and look**: `/`, `/company`, `/workers`, `/nationality/[code]`, `/worker/[id]`
  (accepts the `W01` code), `/kafala`, `/finance`, `/payments`, `/reports`, `/settings`.
- **New routes, built with the existing `ui.jsx` kit and palette**:
  - `/login`, `/forgot-password`, `/reset-password?token=`.
  - `/account` (change password, language, logout everywhere).
  - `/users` (Admin: list, create, edit role/status, reset link).
  - `/audit` (Admin).
- **Shell**: an auth gate (unauthenticated users go to `/login`; the login pages render without the sidebar). The header shows
  user name, role and Logout. Nav items are filtered by permission (Users and Audit are Admin only). The sample-data
  banner shows while any non-archived worker has `record_status=sample` (from `/dashboard`). The mobile drawer closes on Escape,
  and the profile page highlights "All Workers" in the nav.
- **Lists**:
  - Worker directory: search box placeholder becomes "Search by name, ID, Iqama or passport".
  - Sort select: name, ID, Iqama expiry, remaining balance.
  - Pagination control (Prev / page x of y / Next) under card grids and tables.
  - Admin gets a "Show archived" toggle with Restore.
  - Kafala, Finance installment and Payments tables get the same server pagination and search; the Payments page
    also gets a date range.
- **Finance and payments**:
  - Record payment sends an `Idempotency-Key` (generated when the dialog opens).
  - Payment rows gain "Edit" and "Void" (with a reason) where "Delete" was. Voided rows show struck through with a "Voided"
    badge when "Show voided" is on.
  - Expense rows gain "Edit". Delete stays a confirm dialog, now a soft delete.
- **Worker profile**: the payment table keeps its edit/void controls. Two new cards: "Company-side expenses" for this
  worker and "Activity" (audit).
- **Dashboard**: a From/To date range control (default: last 6 months) drives "Paid in period", the recorded part of the
  monthly chart, and recent activity. There is also a new "Recent activity" card. Every number comes from `/dashboard`.
- **Settings**:
  - Language becomes a per-user preference, saved to the server.
  - Backup, Restore and Reset to sample data are Admin-only and call `/admin/*`. "Restore from backup" becomes "Import backup". It is enabled only while the
    database is empty, accepts v1 and v2, and shows the problem report if the file is rejected.
  - The browser-only privacy notice becomes a short note that data is stored on the company server.
- **Company Profile**: Admin gets an Edit button. Values come from `/company`.
- **States**:
  - Every page has a loading state (the existing "Loading records…" style), an error state with Retry, and empty states.
  - Submit buttons disable while a request is in flight, which prevents duplicate submissions.
  - Server field errors are shown under the matching input.
- **Translation**: add Arabic for every new string plus the 4 currently missing validation messages.
- **Removed as data sources**: `data/seed.js`, `data/company.js` and the `localStorage` db (the seed moves to the backend).
  The 4 existing frontend tests stay meaningful: `lib/finance.js` and `lib/validate.js` remain for instant client-side
  feedback.

## 11. Testing

- **Backend unit (Jest)**: finance plan maths (port of the 4 existing cases plus voids and edits), validators, permission
  map, token service (rotation, reuse detection), guards.
- **Backend integration (Jest + supertest)** against `kafala_test` on the same container (migrations applied, data truncated
  between suites):
  - every endpoint's success path, plus 400/401/403/404/409 cases;
  - an RBAC matrix test that walks every protected route × 4 roles against the §6 table;
  - concurrency: two parallel payments that together exceed the balance, so exactly one succeeds;
  - idempotency replay;
  - import of v1 and v2 backups into an empty database, a 409 when the database is not empty, and whole-file rejection
    with a report for malformed files.
- **Frontend (Vitest + React Testing Library + jsdom)**: form validation and field-error mapping, `lib/api.js` refresh
  and retry behaviour, auth gate, `can()` hiding.
- **End to end (Playwright)**: against the real stack (Next dev + Nest + `kafala_e2e` database, seeded):
  - login/logout and the forced password change;
  - session expiry and refresh;
  - each role's restrictions in the UI and through the API;
  - add, edit, archive and restore a worker;
  - record, edit and void a payment, then check that the balance and dashboard update;
  - add, edit and delete an expense;
  - search, filter, sort and paginate;
  - Excel/PDF downloads;
  - backup download and import into an empty database;
  - Arabic/RTL smoke test.
- `TESTING_REPORT.md` records the actual commands run and their output summaries. Nothing counts as done until its tests
  pass.

## 12. Developer workflow

- `docker compose up -d db` starts Postgres on 127.0.0.1:5440. An init script creates `kafala_app`, `kafala` and
  `kafala_test`.
- `backend/` scripts: `start:dev`, `build`, `test`, `test:e2e`, `prisma:generate`, `db:migrate` (`prisma migrate dev`),
  `db:deploy`, `db:seed`, `db:seed:sample`.
- Root scripts: `dev` (Next), `dev:all` (db + api + web, using `concurrently`), `test` (existing node tests + Vitest),
  `test:e2e` (Playwright).
- Env files: `backend/.env` (DATABASE_URL, JWT secrets, CORS_ORIGINS, SEED_ADMIN_*, ALLOW_SAMPLE_RESET), root `.env.local`
  (API_ORIGIN), root `.env` (Docker superuser password). All are git-ignored, with matching `.env.example` files.
- No destructive database command is run against anything except this project's own container. Dropping or resetting
  `kafala` (dev) needs the owner's go-ahead; the test databases may be reset freely.

## 13. Documentation deliverables

`README.md` (updated), `BACKEND_ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_DOCUMENTATION.md`,
`AUTHENTICATION_AND_AUTHORIZATION.md`, `DEVELOPMENT_SETUP.md`, `IMPLEMENTATION_PROGRESS.md` (kept current
module by module), `TESTING_REPORT.md`, `DEPLOYMENT_GUIDE.md`. All go in `docs/` except README.

## 14. Open ambiguities (documented, not blocking)

1. **What the "Future Kafala amount" represents** is not defined anywhere. It is treated exactly as today: a
   company-paid obligation split into installments.
2. **The installment amount is one global value** (SAR 6,000) for every worker. It moves to `app_settings`, read-only in the UI. Making it
   editable later would change every plan retroactively, so that decision is left to the owner.
3. **There is no email service.** Reset links are logged in dev and can be handed over by Admin. SMTP is optional config.
4. **The verified-record reset rule** (§7) is a builder's call.

5. **Production target** *(builder's call, the owner may override)*: one Linux server. Postgres runs in Docker (bound
   to localhost); the NestJS API and the Next.js app run as Node processes under systemd (or PM2), behind Nginx
   terminating HTTPS on a single domain. Nginx routes `/api/v1` to Nest, which means production does not depend on the
   build-time Next rewrite. Cookies are `Secure` in production, and `backend/backups/` and pg_dump files go in a
   root-only directory outside the web root. `DEPLOYMENT_GUIDE.md` is written for this target.

## 15. Left to the builder

Exact library versions (within the constraints above), file layout inside each Nest module, styling details of new
controls (they must reuse `ui.jsx` and the palette), the pagination component's look, the migration and seed
implementation, and the test fixture design.
