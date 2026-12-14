# Kafala Full-Stack Conversion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the browser-only Kafala & workforce dashboard into a multi-user app backed by NestJS + Prisma + PostgreSQL, with logins, RBAC and server-enforced business rules. The existing UI stays as it is.

**Architecture:** The new `backend/` NestJS API (port 4000, prefix `/api/v1`) talks to a dedicated Postgres 16 container on `127.0.0.1:5440`. The existing Next.js app at the repo root keeps its pages. It proxies `/api/v1/*` to Nest through a rewrite, and each page fetches its own data through a small `lib/api.js` client. `StoreProvider` shrinks to session, language, formatting and toasts.

**Tech Stack:** NestJS 12, TypeScript, Prisma 7.10.x (stable) + `@prisma/adapter-pg`, PostgreSQL 16 (Docker), argon2, @nestjs/jwt, @nestjs/swagger, @nestjs/throttler, helmet, class-validator, Jest + supertest. The frontend stays on Next.js 16.5.1 / React 19 / Tailwind 4, plus Vitest + React Testing Library and Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-fullstack-backend-design.md` (read it before starting any task; section numbers below refer to it). Background: `PROJECT_DISCOVERY_REPORT.md`.

## Global Constraints

- Work on branch `feat/fullstack` (create it from `main` before Task 1); commit after every task.
- Never touch other Docker containers (`ecommerce-postgres`, `nba_postgres`, `ecommerce-redis`, `jmk-furniture-mongo-1`, `freeswitch`) or anything outside this repo.
- Postgres container: `kafala-postgres`, image `postgres:16-alpine`, published **only** on `127.0.0.1:5440`. Databases: `kafala` (dev), `kafala_test` (Jest), `kafala_e2e` (Playwright). Runtime role `kafala_app` (NOSUPERUSER, NOCREATEROLE; it needs CREATEDB only if Prisma's shadow database requires it, otherwise use `SHADOW_DATABASE_URL` to `kafala_shadow`).
- Never drop or reset the `kafala` dev database without the owner's go-ahead. Test databases may be reset freely.
- Pin `prisma` and `@prisma/client` to the same **stable** 7.10.x. The npm `latest` tag of `prisma` is an 8.0 RC and must not be used. Use the current stable versions of everything else and record them in `docs/BACKEND_ARCHITECTURE.md`.
- No secrets in git: `backend/.env`, `.env`, `.env.local` are git-ignored; ship `.env.example` files with placeholders.
- Frontend stays JavaScript (no TS conversion). Before editing any Next API (rewrites, env, middleware, navigation), read the relevant guide under `node_modules/next/dist/docs/` (per `AGENTS.md`).
- UI must keep the existing markup, Tailwind classes, palette and copy. New UI is built only from `components/ui.jsx` primitives and existing classes.
- **API wire format:** JSON in camelCase, using the **exact field names and enum strings the frontend uses today**: `kafalaStatus: 'Active'|'Pending'|'Expired'|'Completed'`, `employmentStatus: 'Active'|'Pending'|'Expired'`, `gender: 'Male'|'Female'`, `method: 'Bank transfer'|'SADAD'|'Cheque'|'Cash'`, `category: 'Government fee'|'Iqama renewal'|'Work permit'|'Medical insurance'|'Other expense'`, expense `status: 'Paid'|'Planned'`, `record: 'sample'|'entered'|'verified'`, `nationality: 'BD'|'PK'|'IN'`. The Prisma enum identifiers differ (spaces aren't allowed); the mapping lives in one file, `backend/src/common/enums.ts`.
- Dates go over the wire as `YYYY-MM-DD` strings (Postgres `date`). Money is a JSON number in SAR with at most 2 decimals (Postgres `numeric(12,2)`). "Today" on the server is computed in `APP_TIMEZONE` (default `Asia/Riyadh`).
- Success envelope `{ data, meta? }`; list `meta = { page, pageSize, total, sort }`; error envelope `{ error: { status, code, message, fields? } }`. `message` and `fields` values are the English strings the frontend dictionary (`lib/ar.js`) translates.
- List query standard: `page` (1-based, default 1), `pageSize` (default 20, max 100), `sort` (`field` or `-field`), `q`, plus the named filters.
- Every state-changing service call writes an `audit_log` row in the same transaction.
- Keep `docs/IMPLEMENTATION_PROGRESS.md` current: each task ends by marking its row done, with test evidence (command + pass count).

## Review Focus

1. **Two tabs, or a reload during a token refresh.** The user must stay logged in: the Web Locks serialisation plus the 10-second server grace window (spec §9). Tests are in Task 6 (server grace) and Task 21 (client lock).
2. **Double-clicking Save on Record payment, or a network retry.** Exactly one payment must be stored. The `Idempotency-Key` replay is tested in Task 15; the disabled-while-pending button in Task 23.
3. **A date entered near midnight, or a browser in a different timezone.** `2026-12-05` must stay `2026-12-05` end to end, and "future date" means after today in Asia/Riyadh. Tests are in Task 3 (serialisation) and Task 15 (future check).
4. **A server validation error while the UI is in Arabic.** The message must appear in Arabic under the matching field. Tests are in Task 23 (field mapping) and Task 33 (backend message strings covered by the dictionary).
5. **The access token expiring while a form is open.** Save must transparently refresh, retry once, and keep the typed values. Tested in Task 21.
6. **Photo URLs from imported data** (security review finding). Only `data:image/(jpeg|png|webp);base64,` is accepted on import, and `<Avatar>` renders only the API photo path. A CSP sets `img-src 'self' data: blob:`. Tests are in Task 19 and Task 22.

## File Structure

```
docker-compose.yml                 Postgres service `db` (kafala-postgres) on 127.0.0.1:5440, named volume
docker/postgres-init/01-init.sh    creates kafala_app role + kafala, kafala_test, kafala_e2e, kafala_shadow DBs
.env.example                       POSTGRES_PASSWORD, KAFALA_APP_PASSWORD
backend/
  package.json, tsconfig*.json, nest-cli.json, jest.config.ts, test/jest-e2e.json, .env.example
  prisma.config.ts, prisma/schema.prisma, prisma/migrations/*, prisma/seed.ts, prisma/sample-data.ts
  src/main.ts                       bootstrap: prefix, versioning, helmet, CORS, pipes, filters, swagger
  src/app.module.ts
  src/config/env.ts                 validated env schema (class-validator) + typed ConfigService accessor
  src/database/prisma.service.ts    PrismaService (adapter-pg), transaction helper
  src/common/enums.ts               wire ⇄ Prisma enum maps
  src/common/envelope.ts            ok(), paginated()
  src/common/dto/list-query.dto.ts  ListQueryDto
  src/common/filters/all-exceptions.filter.ts
  src/common/interceptors/request-log.interceptor.ts
  src/common/decorators/{public,require-permissions,current-user}.decorator.ts
  src/common/guards/{jwt-auth,permissions}.guard.ts
  src/common/dates.ts               todayIn(tz), toDateString(), parseDateOnly()
  src/finance/plan.ts               computePlan() pure; finance.module.ts exports PlanService
  src/auth/   auth.controller.ts auth.service.ts token.service.ts password.service.ts mailer.ts dto/*
  src/users/  src/roles/  src/audit/  src/company/  src/settings/  src/nationalities/
  src/workers/  (workers.controller/service, photos.controller/service, dto/*, worker.mapper.ts)
  src/payments/  src/expenses/  src/dashboard/  src/reports/  src/admin/ (backup.service, import.service, v1-mapper.ts, sample-reset.service)
  src/health/
  test/helpers/{app.ts,db.ts,auth.ts,factories.ts}   e2e harness against kafala_test
lib/api.js            fetch client: token memory, refresh-with-lock, retry, ApiError
lib/useApi.js         useApi(path, params) hook
lib/permissions.js    permission constants mirrored from backend
components/StoreProvider.jsx   session + i18n + toasts (db removed)
components/Shell.jsx           auth gate, user menu, permission-filtered nav
components/ui.jsx              + Pagination, LoadingState, ErrorState; Footer pending state
components/forms.jsx           forms call API; server field errors mapped
app/login, app/forgot-password, app/reset-password, app/account, app/users, app/audit   new pages
vitest.config.mjs, tests/unit/*.test.jsx         frontend component/unit tests
playwright.config.mjs, e2e/*.spec.js             end-to-end
docs/*.md                                        9 deliverable docs (README at root)
```

---

## Phase A: Infrastructure

### Task 1: Dedicated Postgres container

**Files:** Create `docker-compose.yml`, `docker/postgres-init/01-init.sh`, `.env.example`, `docs/IMPLEMENTATION_PROGRESS.md`; Modify `.gitignore` (add `.env`, `.env.local`, `backend/.env`, `backend/backups/`, `test-results/`, `playwright-report/`, `.playwright-mcp/`).

**Interfaces:** Produces `postgresql://kafala_app:<pw>@127.0.0.1:5440/{kafala,kafala_test,kafala_e2e,kafala_shadow}`.

- [ ] **Step 1:** Write `docker-compose.yml`: service `db`, `container_name: kafala-postgres`, `ports: ["127.0.0.1:5440:5432"]`, volume `kafala_pgdata`, healthcheck `pg_isready`, env from root `.env`. Write the init script to create role `kafala_app` (LOGIN, NOSUPERUSER, password from `KAFALA_APP_PASSWORD`) and the four databases owned by it. Generate the real `.env` with random passwords (`openssl rand -hex 24`).
- [ ] **Step 2:** Run `docker compose up -d db && docker compose ps`. Expected: `kafala-postgres` is healthy, and `docker port kafala-postgres` shows only `127.0.0.1:5440`.
- [ ] **Step 3:** Run `docker exec kafala-postgres psql -U kafala_app -d kafala -tc "select current_user, rolsuper from pg_roles where rolname=current_user"`. Expected: `kafala_app | f`. Also run `docker ps` and confirm the other containers are unchanged.
- [ ] **Step 4:** Create `docs/IMPLEMENTATION_PROGRESS.md` with one row per task in this plan (status, evidence). Commit: `chore: add dedicated Postgres container on 127.0.0.1:5440`.

### Task 2: NestJS skeleton with cross-cutting concerns

**Files:** Create everything under `backend/` except the domain modules: `main.ts`, `app.module.ts`, `config/env.ts`, `database/prisma.service.ts`, `common/*` (envelope, filter, interceptor, list-query DTO, dates), `health/*`, `test/helpers/app.ts`, `test/health.e2e-spec.ts`, `.env.example`.

**Interfaces (produced):**
- `ok<T>(data: T, meta?): {data, meta?}`; `paginated<T>(items: T[], total: number, q: ListQueryDto): {data: T[], meta}`
- `class ListQueryDto { page=1; pageSize=20 (max 100); sort?: string; q?: string }`; `parseSort(sort, allowed: Record<string,string>, fallback)` returns a Prisma `orderBy` (an unknown field gives a 400 with `fields.sort`).
- `AllExceptionsFilter`: HttpException → its status; Prisma `P2002` → 409 with `fields[<camelCaseField>] = 'Another worker already has this <passport number|Iqama number>.'` for those two indexes, otherwise `'Already exists.'`; `P2025` → 404 `'Not found.'`; anything else → 500 `'Something went wrong. Please try again.'` (logged with stack, never returned).
- `todayIn(tz: string): string` (YYYY-MM-DD); `PrismaService.tx<T>(fn: (tx) => Promise<T>): Promise<T>`.
- `createTestApp(): Promise<INestApplication>` (test helper; same bootstrap as `main.ts`).

- [ ] **Step 1:** Scaffold with `npx @nestjs/cli@12 new backend --package-manager npm --skip-git --strict`; add deps (`@nestjs/config @nestjs/swagger @nestjs/throttler @nestjs/jwt helmet class-validator class-transformer cookie-parser argon2 @prisma/client@7.10.1 @prisma/adapter-pg pg`; dev: `prisma@7.10.1 supertest @types/supertest @types/cookie-parser`).
- [ ] **Step 2:** Write `test/health.e2e-spec.ts`:
  - `GET /api/v1/health` returns 200 and body `{data:{status:'ok', db:'up'}}`.
  - `GET /api/v1/nope` returns 404 and the body has `error.status === 404` and no `stack` key.
  - The response has the `x-content-type-options: nosniff` header.
  - A 101st request within a minute returns 429 (use a throttler override in test with limit 3 to keep it fast).
- [ ] **Step 3:** Run `cd backend && npm run test:e2e -- health`. Expected: FAIL.
- [ ] **Step 4:** Implement `main.ts`:
  - `setGlobalPrefix('api')` + `enableVersioning({type: URI, defaultVersion: '1'})`;
  - `helmet()`, `cookieParser()`, CORS from `CORS_ORIGINS` with credentials;
  - global `ValidationPipe({whitelist, forbidNonWhitelisted, transform})` with an `exceptionFactory` that produces `fields` (first constraint message per property);
  - `AllExceptionsFilter`, `RequestLogInterceptor` (method, url, status, ms, userId);
  - `ThrottlerGuard` global (100/min);
  - Swagger at `/api/docs` unless `NODE_ENV=production && SWAGGER!=='true'`.
  - `env.ts` validates `DATABASE_URL, JWT_ACCESS_SECRET (≥32 chars), REFRESH_COOKIE_SECURE, CORS_ORIGINS, APP_TIMEZONE, ALLOW_SAMPLE_RESET, PORT=4000`. The app fails fast on invalid env.
- [ ] **Step 5:** Run `npm run test:e2e -- health && npm run build`. Expected: PASS, build clean.
- [ ] **Step 6:** Commit: `feat(backend): NestJS skeleton with envelope, errors, logging, throttling, swagger`.

### Task 3: Prisma schema and first migration

**Files:** Create `backend/prisma.config.ts`, `backend/prisma/schema.prisma`, migration `prisma/migrations/<ts>_init/migration.sql` (generated, then extended with raw SQL), `backend/src/common/enums.ts`, `backend/test/helpers/db.ts`, `backend/test/schema.e2e-spec.ts`.

**Interfaces (produced):** Prisma models `User, Role, Permission, RolePermission, RefreshToken, PasswordResetToken, CompanyProfile, AppSettings, Nationality, Worker, WorkerPhoto, Payment, Expense, AuditLog`, with exactly the columns, enums, FKs and on-delete behaviour of spec §7. Also produced:
- Sequences `worker_code_seq`, `payment_code_seq`, `expense_code_seq`, with codes formatted `W` + 2-digit padding minimum (`W01`, `W123`), `P` + 6 digits, `X` + 6 digits.
- `enums.ts`: `toWire.method(p)`, `fromWire.method(w)`, the same for `category`, `kafalaStatus`, `employmentStatus`, `gender`, `record`, `expenseStatus`.
- `resetDb(prisma)`: truncates every table except `_prisma_migrations` and restarts the sequences.

- [ ] **Step 1:** Write `test/schema.e2e-spec.ts` (runs on `kafala_test` after `prisma migrate deploy`):
  - Inserting two non-archived workers with the same `iqama` throws P2002, and archiving the first allows the second.
  - The passport uniqueness check is case-insensitive (the value is stored uppercase).
  - `age = 17` violates a CHECK.
  - `kafala_status='Completed'` with a null `transfer_date` violates a CHECK.
  - `contract_expiry <= contract_start` violates a CHECK.
  - Payment `amount = 0` violates a CHECK.
  - Deleting a worker that has payments fails (RESTRICT).
  - A `date` column round-trips `'2026-12-05'` unchanged when the client TZ is `Pacific/Kiritimati` (set `process.env.TZ` in the test).
- [ ] **Step 2:** Run `npm run test:e2e -- schema`. Expected: FAIL (no schema).
- [ ] **Step 3:** Write `schema.prisma` (generator `prisma-client`, `previewFeatures` only if needed; datasource via `prisma.config.ts` with the adapter-pg pattern; `@db.Date` for dates; `@db.Decimal(12,2)` for money; `citext` extension for email). Run `npx prisma migrate dev --name init --create-only`, then append raw SQL:
  - partial unique indexes `workers_iqama_active_key ON workers(iqama) WHERE archived_at IS NULL` and `workers_passport_active_key ON workers(upper(passport)) WHERE archived_at IS NULL`;
  - CHECK constraints from §7;
  - the 3 sequences;
  - `pg_trgm` + a GIN index on `lower(name)`.
- [ ] **Step 4:** Run `npx prisma migrate dev && DATABASE_URL=$TEST_DATABASE_URL npx prisma migrate deploy && npm run test:e2e -- schema`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(db): initial schema with constraints, partial unique indexes and sequences`.

### Task 4: Seeds (reference data, admin, sample data)

**Files:** Create `backend/prisma/seed.ts`, `backend/prisma/sample-data.ts` (a port of `data/seed.js`, same 20 rows / 41 payments / 5 expenses, `record='sample'`), `backend/src/roles/permissions.ts`, `backend/test/seed.e2e-spec.ts`; add `db:seed`, `db:seed:sample` scripts.

**Interfaces (produced):**
- `PERMISSIONS` is a const array of the 25 permission keys in spec §6, including `admin:import`.
- `ROLE_GRANTS: Record<'admin'|'hr'|'finance'|'viewer', Permission[]>`. It is exactly the §6 table **plus** `expenses:create` and `expenses:update` for HR (already in §6).
- `seedReference(prisma)` (idempotent upserts) seeds:
  - roles and permissions;
  - nationalities BD/PK/IN (labels Bangladesh/Pakistan/India, adjectives, slugs, sort order);
  - the company row (the 3 values from `data/company.js`);
  - settings (`installment_amount 6000`, `iqama_alert_days 90`).
- `seedAdmin(prisma, email, password?)`: if no password is given, it generates a 20-character random one and prints it once. It sets `must_change_password=true`.
- `seedSample(prisma, {today: string})` loads the sample data and fails if any worker exists.

- [ ] **Step 1:** Write the tests:
  - Running `seedReference` twice leaves the counts unchanged: 4 roles, 25 permissions, 3 nationalities, 1 company row, 1 settings row.
  - The `ROLE_GRANTS.hr` grants include `expenses:create` and exclude `expenses:delete` and `workers:update-amount`.
  - `seedSample` creates 20 workers, 41 payments and 5 expenses. The total amount is 644500 and the sum of payments is 246000.
  - Calling `seedSample` a second time rejects.
  - The worker codes are W01–W20, and the next value of `worker_code_seq` is 21.
- [ ] **Step 2:** Run them. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run them again; expected PASS. Also run `npm run db:seed` against dev with `SEED_ADMIN_EMAIL=admin@kafala.local`; expected: it prints the generated password once.
- [ ] **Step 5:** Commit: `feat(db): reference, admin and sample seeds`.

## Phase B: Foundation

### Task 5: Installment plan service (finance)

**Files:** Create `backend/src/finance/plan.ts`, `finance.module.ts`, `plan.service.ts`, `plan.spec.ts`.

**Interfaces (produced):**
- `type Plan = {amount, months, final, paid, remaining, monthsLeft, nextDue, pct, schedule: {n, amount, covered, status: 'Paid'|'Part paid'|'Due'}[]}` (numbers in SAR), identical in shape to `lib/finance.js` `plan()`.
- `computePlan(amount: number|string|Decimal, payments: {amount: number|string|Decimal}[], installment: number): Plan`. The arithmetic is done in integer halalas.
- `PlanService.forWorker(tx, workerId): Promise<Plan>` uses non-voided payments and the installment value from settings.
- `PlanService.forWorkers(tx, ids): Promise<Map<string, Plan>>` uses one grouped query.

- [ ] **Step 1:** Port the 4 cases from `tests/finance.test.js`: 30000 → 5×6000; 27500 with 9000 paid gives months 5, final 3500, remaining 18500, monthsLeft 4 and statuses `[Paid, Part paid, Due, Due, Due]`; `plan(0).months === 0`; `plan(6000.01)` gives months 2 and final 0.01. Add the following:
  - an `installment = 5000` case: 12000 gives 3 months, final 2000;
  - `PlanService.forWorker` ignores voided payments (integration, `kafala_test`).
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS (`npx jest finance`).
- [ ] **Step 5:** Commit: `feat(finance): server-side installment plan`.

### Task 6: Authentication (login, tokens, sessions)

**Files:** Create `backend/src/auth/{auth.module,auth.controller,auth.service,token.service,password.service}.ts`, `dto/{login,change-password}.dto.ts`, `common/guards/jwt-auth.guard.ts`, `common/decorators/{public,current-user}.decorator.ts`, `test/auth.e2e-spec.ts`, `src/auth/token.service.spec.ts`, `test/helpers/auth.ts`.

**Interfaces (produced):**
- `type AuthUser = {id, email, fullName, role: 'admin'|'hr'|'finance'|'viewer', permissions: string[], mustChangePassword: boolean, language: 'en'|'ar'}`
- `@Public()`, `@CurrentUser()`. `JwtAuthGuard` is global and validates the access JWT (`sub`, `role`, `tv`, 15 min). The user must be ACTIVE and `tv === token_version`, otherwise 401 `'Your session has ended. Please sign in again.'`.
- When `mustChangePassword` is true, every route except `GET /auth/me`, `POST /auth/change-password` and `POST /auth/logout` returns 403 `code: 'PASSWORD_CHANGE_REQUIRED'`.
- Endpoints (spec §8):
  - `POST /auth/login {email,password}` returns `{data:{accessToken, user: AuthUser}}` and sets the cookie `kafala_rt` (httpOnly, SameSite=Strict, Path=`/api/v1/auth`, Secure when `REFRESH_COOKIE_SECURE=true`, 7 days).
  - `POST /auth/refresh` (requires the header `X-Requested-With: kafala`, else 403) returns the same shape and rotates the cookie.
  - `POST /auth/logout` returns 204 and clears the cookie.
  - `POST /auth/logout-all` returns 204 and bumps `token_version`.
  - `GET /auth/me`.
  - `POST /auth/change-password {currentPassword,newPassword}` returns 204, bumps `token_version` and issues new tokens.
  - Password rule: 10–128 chars, containing at least one letter and one digit; message `'Use at least 10 characters, with letters and digits.'`.
- `TokenService.rotate(rawToken, meta)` handles rotation, reuse detection and the grace window (algorithm below).
- Test helper: `loginAs(app, role): Promise<{token, cookie, user}>` creates the user if missing.

**Rotation algorithm (not determined by the tests alone):**
```
row = find by sha256(raw); if !row or row.expires_at < now → 401
if row.revoked_at is null:
    revoke row; create successor (same family_id); row.replaced_by_id = successor.id
    graceCache.set(row.id, successorRaw, ttl 10s)        // in-memory LRU; raw tokens are never persisted
    return successorRaw
if now - row.revoked_at <= 10s and graceCache.has(row.id): return graceCache.get(row.id)   // concurrent tab
revoke all tokens with row.family_id; audit 'auth.refresh_reuse'; → 401
```
(The grace cache is per process. That is acceptable for the single-instance deployment target; this is noted in AUTHENTICATION_AND_AUTHORIZATION.md.)

- [ ] **Step 1:** Write the e2e tests:
  - Login succeeds and the cookie flags are correct.
  - A wrong password returns 401 `'Email or password is incorrect.'` and does not reveal whether the account exists.
  - The 6th attempt within 15 minutes returns 423 `'Too many attempts. Try again in 15 minutes.'`.
  - A disabled user gets 401.
  - Refresh without the header returns 403.
  - Refresh rotates the cookie.
  - The same old cookie used again within 10s returns 200 with the same successor (Review Focus 1).
  - The old cookie used after 10s (advance time with a fake clock injected into `TokenService`) returns 401, and the successor is then also rejected (family revoked).
  - After logout, refresh returns 401.
  - After logout-all, an existing access token returns 401.
  - A `mustChangePassword` user calling `GET /workers` gets 403 `PASSWORD_CHANGE_REQUIRED`; after change-password they get 200.
  - The audit log has `auth.login`, `auth.login_failed` and `auth.refresh_reuse` rows.
- [ ] **Step 2:** FAIL → **Step 3:** implement (argon2id with library defaults; `crypto.randomBytes(32).toString('base64url')` for refresh tokens; sha256 for storage) → **Step 4:** PASS (`npm run test:e2e -- auth` + `npx jest token.service`).
- [ ] **Step 5:** Commit: `feat(auth): login, rotating refresh tokens with reuse detection, session invalidation`.

### Task 7: Password reset

**Files:** Create `backend/src/auth/mailer.ts` (`Mailer` interface, `ConsoleMailer`, `SmtpMailer` behind `SMTP_URL`), `dto/{forgot,reset}-password.dto.ts`; extend `auth.controller/service`; Test `test/password-reset.e2e-spec.ts`.

**Interfaces (produced):**
- `POST /auth/forgot-password {email}` always returns 202. For an existing ACTIVE user it creates a token (1 h, single use) and calls `mailer.sendReset(email, link)`, where `link = ${APP_URL}/reset-password?token=<raw>`.
- `POST /auth/reset-password {token,newPassword}` returns 204. It marks the token used, bumps `token_version` and clears the lockout. A bad, expired or used token returns 400 `'This reset link is invalid or has expired.'`.
- `createResetLink(userId): Promise<string>` is reused by Users (Task 10).

- [ ] **Steps 1–4 (TDD):**
  - An unknown email returns 202 and the mailer is not called.
  - A known email returns 202 and the mailer is called once with a link containing `token=`.
  - The reset works.
  - Reusing the token returns 400.
  - An expired token (fake clock) returns 400.
  - Old access tokens stop working after the reset.
  - Forgot-password is throttled to 5/min.
- [ ] **Step 5:** Commit: `feat(auth): password reset with pluggable mailer`.

### Task 8: Permissions guard

**Files:** Create `backend/src/common/decorators/require-permissions.decorator.ts`, `common/guards/permissions.guard.ts`, `src/roles/{roles.module,roles.controller,roles.service}.ts`; Test `src/common/guards/permissions.guard.spec.ts`.

**Interfaces (produced):** `@RequirePermissions(...p: Permission[])` (all listed permissions are required). A missing permission returns 403 `'You do not have permission to do this.'` with `code: 'FORBIDDEN'`. The user's permission list is loaded at token validation and cached per request. `GET /roles` (`users:manage`) returns roles with their permissions.

- [ ] **Steps 1–4 (TDD):**
  - The guard allows a handler with no decorator for any authenticated user.
  - It denies `viewer` on `workers:create`.
  - It allows `hr` on `expenses:create`.
  - It denies `hr` on `expenses:delete`.
  - `@Public()` routes skip both guards.
- [ ] **Step 5:** Commit: `feat(auth): permission-based authorization`.

### Task 9: Audit log

**Files:** Create `backend/src/audit/{audit.module,audit.service,audit.controller}.ts`, `dto/audit-query.dto.ts`; Test `test/audit.e2e-spec.ts`.

**Interfaces (produced):**
- `AuditService.record(tx, {actorId, action, entityType, entityId?, summary, changes?, ip?}): Promise<void>`.
- `diff(before, after, fields): Record<string,{from,to}>` drops `passwordHash`, token fields and photo data.
- `GET /audit?actor&entityType&entityId&from&to&page&pageSize` (`audit:read`) returns `{id, at, actor:{id,fullName}|null, action, entityType, entityId, summary, changes}`.
- `AuditService.recent({scope: 'all'|'workers'|'finance'|'nonAuth', limit, from?, to?})` is used by the dashboard.

- [ ] **Steps 1–4 (TDD):**
  - `record` inside a transaction that then throws leaves no row (atomicity).
  - `diff` never contains `passwordHash`.
  - `GET /audit` returns 403 for HR and 200 with paging for Admin.
  - `recent('finance')` returns only `payment.*` and `expense.*` actions.
- [ ] **Step 5:** Commit: `feat(audit): transactional audit log`.

### Task 10: Users management

**Files:** Create `backend/src/users/{users.module,users.controller,users.service}.ts`, `dto/*`; Test `test/users.e2e-spec.ts`.

**Interfaces (produced)**, all `users:manage`:
- `GET /users?q&role&status&page&sort` returns `{id, email, fullName, role, status, language, lastLoginAt, createdAt}`, never hashes.
- `POST /users {email, fullName, role, password?}`: with no password, a temporary password is generated and returned once in `data.temporaryPassword`. The new user has `must_change_password=true`.
- `PATCH /users/:id {fullName?, role?}`.
- `PATCH /users/:id/status {status}` bumps `token_version` when disabling.
- `POST /users/:id/reset-password-link` returns `{link}`.
- `PATCH /auth/me/preferences {language}` is open to any user (added to the auth controller).
- Guard rail: Admin cannot disable or demote themselves, or the last active admin. That returns 409 `'At least one active administrator is required.'`.

- [ ] **Steps 1–4 (TDD):**
  - A duplicate email (case-insensitive) returns 409 with `fields.email`.
  - Responses never include `passwordHash`; assert with a deep key scan.
  - A disabled user's access token is rejected on the next request.
  - The last-admin rule holds.
  - HR gets 403 on every `/users` route.
  - The language preference persists and `GET /auth/me` reflects it.
- [ ] **Step 5:** Commit: `feat(users): admin user management`.

## Phase C: Business modules

### Task 11: Company, settings, nationalities

**Files:** Create `backend/src/{company,settings,nationalities}/*`; Test `test/reference.e2e-spec.ts`.

**Interfaces (produced):**
- `GET /company` returns `{name, type, unifiedNumber}`.
- `PATCH /company` (`company:update`) validates: name 2–200 characters; unifiedNumber `^7\d{9}$` with message `'A Unified National Number has 10 digits and starts with 7.'`.
- `GET /settings` returns `{installmentAmount, iqamaAlertDays, sampleResetEnabled}`.
- `GET /nationalities` returns `[{code,label,adjective,slug}]`, ordered.
- `SettingsService.get(tx?)` is used by other services.

- [ ] **Steps 1–4 (TDD):**
  - Any role can GET all three.
  - Only Admin can PATCH company; it is audited as `company.update`.
  - An invalid unified number returns 400 `fields.unifiedNumber`.
  - `sampleResetEnabled` is false when `NODE_ENV=production`.
- [ ] **Step 5:** Commit: `feat: company profile, settings and nationalities endpoints`.

### Task 12: Workers

**Files:** Create `backend/src/workers/{workers.module,workers.controller,workers.service,worker.mapper}.ts`, `dto/{create-worker,update-worker,worker-query}.dto.ts`; Test `test/workers.e2e-spec.ts`.

**Interfaces (produced):**
- **Worker JSON** (`toWorkerDto`): `{id, code, name, nationality, age, gender, passport, iqama, iqamaExpiry, mobile, location, homeAddress, employer, previousEmployer, homeEmployer, jobTitle, employmentStatus, kafalaStatus, transferDate, contractStart, contractExpiry, amount, record, verifiedAt, verifiedBy:{id,fullName}|null, archivedAt, photoUrl: string|null ('/api/v1/workers/<id>/photo?v=<updatedAt epoch>'), iqamaStatus: 'Valid'|'Expiring soon'|'Expired', plan: Plan}`. In lists `plan.schedule` is omitted.
- `GET /workers?q&nationality&kafalaStatus&employmentStatus&iqamaStatus&archived(bool, admin only)&sort(name|code|iqamaExpiry|remaining|amount)&page&pageSize`. `q` matches name (ILIKE), code, iqama or passport (exact, case-insensitive). The `remaining` sort uses a SQL subquery: `amount - coalesce(sum(non-voided payments),0)`.
- `GET /workers/:idOrCode` returns the full DTO; an archived worker is visible to Admin only (otherwise 404).
- `POST /workers` (`workers:create`). The body is the current `WorkerForm` fields; `amount` is accepted only with `workers:update-amount` (otherwise 403 `fields.amount`); `record` is accepted only with `workers:verify`, and defaults to `'entered'`.
- `PATCH /workers/:id` (`workers:update`) applies the same field-level permission rules. When a non-admin changes any field of a `verified` worker, `record` becomes `'entered'` and `verified_*` are cleared. Changing `kafalaStatus` is audited with `{kafalaStatus:{from,to}}`. Normalisation: mobile has spaces stripped; passport is uppercased.
- DTO validation messages are the exact strings from `lib/validate.js` (`'This field is required.'`, `'Enter an age from 18 to 65.'`, `'Use 6 to 12 letters and digits.'`, `'An Iqama number has 10 digits and starts with 2.'`, `'Use the format +966 5X XXX XXXX.'`, `'Enter a date.'`, `'Expiry must be after the start date.'`, `'Enter the date of the completed transfer.'`, `'Enter an amount of 0 or more, with up to 2 decimals.'`, `'Amount is too large.'`). They live in a shared validator file `common/validators/worker-rules.ts`.
- `POST /workers/:id/archive` (`workers:archive`) and `POST /workers/:id/restore` (`workers:restore`). A restore conflict returns 409 with `fields.passport` / `fields.iqama`.
- `GET /workers/:id/activity` returns audit rows for that entity, plus its payments and expenses (`workers:read`).
- `iqamaStatus` is computed against `todayIn(APP_TIMEZONE)` and `settings.iqamaAlertDays`.

- [ ] **Step 1:** Write the e2e tests:
  - The list paginates: with the sample seed and `pageSize=5`, `total=20` and 4 pages.
  - `q=W01` finds Rafiqul; `q=2000000003` finds W03; `q=xbd03` finds W03.
  - The filters combine correctly.
  - `sort=-remaining` orders correctly.
  - An unknown sort returns 400.
  - Create as HR without an amount works; as HR with an amount it returns 403 `fields.amount`.
  - A duplicate iqama returns 409 `fields.iqama` `'Another worker already has this Iqama number.'`.
  - The new worker's code is W21. After archiving W21 and creating another worker, the code is W22 (never reused).
  - HR edits a verified worker and the record becomes `entered`.
  - Archive hides the worker from the list for HR; Admin with `archived=true` sees it; restore works.
  - Restore conflict: archive W03, create a new worker with W03's iqama, then restoring W03 returns 409 (Review Focus).
  - Viewer gets 403 on POST, PATCH and archive.
  - Every write creates an audit row.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(workers): CRUD, search, filters, sorting, pagination, archive/restore`.

### Task 13: Worker photos

**Files:** Create `backend/src/workers/{photos.controller,photos.service}.ts`; Test `test/photos.e2e-spec.ts`.

**Interfaces (produced):**
- `PUT /workers/:id/photo` (`workers:update`) takes a raw body with `Content-Type` `image/jpeg|png|webp`, at most 150 KB. The magic bytes are verified and must match the type. Otherwise it returns 415 `'Upload a JPEG, PNG or WebP image.'` or 413 `'The photo is too large.'`.
- `DELETE /workers/:id/photo` returns 204.
- `GET /workers/:id/photo` (`workers:read`) streams the bytes with the stored mime type, `Cache-Control: private, max-age=86400` and `X-Content-Type-Options: nosniff`.
- Photo changes bump `workers.updated_at` and are audited (without the bytes).

- [ ] **Steps 1–4 (TDD):**
  - A valid JPEG returns 204 and GET returns the same bytes.
  - A PNG sent with an image/jpeg header returns 415.
  - A 200 KB upload returns 413.
  - A viewer PUT returns 403.
  - GET without auth returns 401.
- [ ] **Step 5:** Commit: `feat(workers): photo storage`.

### Task 14: Update Kafala amount

**Files:** Modify `workers.controller/service`; Create `dto/update-amount.dto.ts`; Test `test/amount.e2e-spec.ts`.

**Interfaces (produced):** `PATCH /workers/:id/amount {amount}` (`workers:update-amount`). Inside a transaction it runs `SELECT … FOR UPDATE` on the worker, then checks that amount ≥ the non-voided paid total; otherwise 400 `fields.amount = 'Amount cannot be lower than the SAR <paid> already paid.'`. It returns the full Worker DTO and audits `worker.amount`.

- [ ] **Steps 1–4 (TDD):**
  - Finance can update; HR gets 403.
  - W01 (12000 paid) set to 11000 returns 400 with the exact message `'Amount cannot be lower than the SAR 12000 already paid.'`.
  - 30000 → 36000 makes the plan months 6.
- [ ] **Step 5:** Commit: `feat(workers): guarded amount updates`.

### Task 15: Payments

**Files:** Create `backend/src/payments/*` (`payments.module/controller/service`, `dto/{create,update,void,query}-payment.dto.ts`); Test `test/payments.e2e-spec.ts`.

**Interfaces (produced):**
- **Payment JSON:** `{id, code, workerId, worker:{id, code, name}, amount, date, method, reference, note, voidedAt, voidedBy, voidReason, createdAt, createdBy}`.
- `GET /payments?workerId&from&to&method&includeVoided(default false)&q(reference)&sort(date|amount, default -date)&page&pageSize` returns the list with `meta.totalAmount` (the sum of the non-voided filtered amounts).
- `POST /payments` (`payments:create`) takes `{workerId, amount, date, method, reference?, note?}` and the optional header `Idempotency-Key` (uuid). In one transaction it locks the worker row, checks remaining, inserts the payment and audits it.
- `PATCH /payments/:id` (`payments:update`) takes `{amount?, date?, method?, reference?, note?}`; the same balance check excludes the payment being edited. A voided payment returns 409 `'A voided payment cannot be edited.'`.
- `POST /payments/:id/void {reason (3–300 chars)}` (`payments:void`). A second void returns 409.
- **Messages:**
  - `'Enter an amount above 0.'`
  - `'Amount exceeds the remaining balance of SAR <remaining>.'`
  - `'Enter a date.'`
  - `'A recorded payment cannot be dated in the future.'` (compared to `todayIn(APP_TIMEZONE)`)
  - `'This worker is archived.'` (409 for archived workers)

- [ ] **Step 1:** Write the e2e tests:
  - Create works, and the worker's `plan.paid` increases.
  - Overpay returns 400 with the exact message.
  - A date of tomorrow in Riyadh returns 400 (Review Focus 3; freeze time to 2026-12-14T22:30Z, which is 01:30 on the 15th in Riyadh, so `2026-12-15` is allowed and `2026-12-16` is rejected).
  - The same `Idempotency-Key` twice returns the same `id`, and the count rises by 1 (Review Focus 2).
  - **Concurrency:** a worker with remaining 6000 receives two parallel 6000 POSTs (different keys). Exactly one gets 201 and one gets 400.
  - Void excludes the payment from paid and the list, and `includeVoided=true` shows it.
  - Editing a voided payment returns 409.
  - HR and Viewer POST return 403.
  - `meta.totalAmount` is correct with a `workerId` filter.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(payments): ledger with locking, idempotency, edit and void`.

### Task 16: Expenses

**Files:** Create `backend/src/expenses/*`; Test `test/expenses.e2e-spec.ts`.

**Interfaces (produced):**
- **Expense JSON:** `{id, code, workerId, worker:{id,code,name}, category, amount, date, status, note, createdAt}`.
- `GET /expenses?workerId&category&status&from&to&sort(date|amount)&page&pageSize` returns `meta.totalAmount`.
- `POST /expenses` (`expenses:create`) takes `{workerId, category, amount, date, status, note?}`; a missing worker gives `'Choose a worker.'`.
- `PATCH /expenses/:id` (`expenses:update`).
- `DELETE /expenses/:id` (`expenses:delete`) is a soft delete returning 204. Deleted expenses are excluded everywhere.

- [ ] **Steps 1–4 (TDD):**
  - HR can create and update; HR delete returns 403; Finance delete returns 204.
  - Changing Planned → Paid via PATCH works.
  - A deleted expense is absent from the list and the totals.
  - Amount 0 returns 400.
  - Viewer POST returns 403.
- [ ] **Step 5:** Commit: `feat(expenses): expenses with soft delete`.

### Task 17: Dashboard aggregates

**Files:** Create `backend/src/dashboard/*`; Test `test/dashboard.e2e-spec.ts`.

**Interfaces (produced):** `GET /dashboard?from&to` (`dashboard:read`; defaults: `from` = the first day of the month 5 months ago, `to` = today in Riyadh). It returns:

```
{ totals:{amount, paid, remaining, monthly, withBalance, paidInPeriod},
  headcount:{total, byNationality:{BD,PK,IN}, activeEmployment, pendingTransfers, completedTransfers},
  byKafalaStatus:{Active,Pending,Expired,Completed},
  progress:[{key:'all'|'BD'|'PK'|'IN', amount, paid, remaining, pct}],
  monthly:[{month:'YYYY-MM', value, projected:false} … for each month in range] ++ 6 projected months after the current month,
  iqamaAlerts:[{id, code, name, nationality, iqamaExpiry, iqamaStatus}],  // sorted by expiry
  recentActivity:[{at, actor, action, summary, entityType, entityId}],    // 10, scoped by role (spec §8)
  hasSampleData: boolean }
```

Every figure comes from SQL aggregates over non-archived workers and non-voided payments, using `$queryRaw` with parameters only. The projection reproduces `monthlySeries`: for each future month i, sum over workers of `min(installment, max(0, remaining - i*installment))`.

- [ ] **Steps 1–4 (TDD)**, sample seed with the frozen date 2026-12-14:
  - `totals = {amount:644500, paid:246000, remaining:398500, monthly:90000, withBalance:15}`.
  - Headcount: BD 8, PK 6, IN 6, activeEmployment 13, pending 5, completed 8.
  - `iqamaAlerts` contains exactly W14, W07, W05 (Expired) and W20, W03, W13, W10, W18, W02 (Expiring soon), in date order.
  - The projected months are `[90000, 87500, 81000, 63000, 40000, 22000]`.
  - Voiding a payment changes `paid`.
  - An archived worker is excluded.
  - HR's `recentActivity` has no `payment.*` entries.
  - `from > to` returns 400.
- [ ] **Step 5:** Commit: `feat(dashboard): database-backed KPIs, charts, alerts and activity`.

### Task 18: Reports

**Files:** Create `backend/src/reports/*`; Test `test/reports.e2e-spec.ts`.

**Interfaces (produced):**
- `GET /reports/summary` (`reports:read`) returns `[{nationality, workers, amount, paid, remaining}]`.
- `GET /reports/export-data?nationality` (`reports:export`) returns `{company, generatedOn, workers: WorkerDto[] (with plan incl. schedule), payments: PaymentDto[] (non-voided), expenses: ExpenseDto[]}`, limited to the selected non-archived workers. It is audited as `report.export`.

- [ ] **Steps 1–4 (TDD):**
  - The summary equals the sums for BD, PK and IN from the sample seed (BD: amount 213500, paid 108000).
  - `export-data?nationality=PK` returns 6 workers and only their payments.
  - Viewer is allowed.
  - An audit row is written.
- [ ] **Step 5:** Commit: `feat(reports): summary and export data`.

### Task 19: Admin backup, import and sample reset

**Files:** Create `backend/src/admin/{admin.module,admin.controller,backup.service,import.service,v1-mapper,sample-reset.service}.ts`, `test/fixtures/{v1-sample.json,v2-sample.json,v1-bad.json}`; Test `test/admin.e2e-spec.ts`.

**Interfaces (produced):**
- `GET /admin/backup` (`admin:backup`) returns the attachment `backup-YYYY-MM-DD.json`: `{version:2, exportedAt, company, settings, workers:[…with photo:'data:image/…;base64,…'|null, archivedAt], payments:[…incl. voided], expenses:[…incl. deleted]}`.
- `POST /admin/import` (`admin:import`) takes a JSON body of at most 20 MB.
  - If any worker, payment or expense row exists, it returns 409 `'Import is only possible while the database is empty.'`.
  - `version: 1` goes through `mapV1(json): V2Payload`: method/category strings pass through unchanged (they are already wire strings), `photo` becomes the v2 photo, and the old payment/expense ids go into `note` only when the note is empty.
  - Every record is validated with the same rule set as the DTOs. A photo must match `^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$` (Review Focus 6).
  - Payments are also checked against each worker's balance.
  - Any problem returns 422 `{error:{code:'IMPORT_INVALID', message:'The file was not imported.', problems:[{path:'workers[3].iqama', message}]}}` and nothing is written.
  - On success, everything is written in one transaction: worker codes are kept, `setval(worker_code_seq, max+1)`, and one audit row `admin.import` with counts is written.
- `POST /admin/sample-reset` (`admin:sample-reset`) returns 403 unless `ALLOW_SAMPLE_RESET=true && NODE_ENV!=='production'`. It truncates the business tables (not users, roles or audit), runs `seedSample`, and audits.

- [ ] **Steps 1–4 (TDD):**
  - Backup → reset DB → import v2 gives identical counts and totals.
  - Importing v1 (`seed()` output serialised, the fixture) gives 20 workers and `totals.paid` 246000.
  - Importing into a non-empty database returns 409.
  - `v1-bad.json` (one payment without a date, one worker with `photo: 'https://evil.example/x.png'`) returns 422 listing both problems, and the counts stay 0.
  - Sample reset with the flag off returns 403.
  - HR gets 403 on all three routes.
- [ ] **Step 5:** Commit: `feat(admin): backup, empty-database import (v1/v2) and dev sample reset`.

### Task 20: RBAC matrix test

**Files:** Create `backend/test/rbac-matrix.e2e-spec.ts`, `backend/test/helpers/routes.ts`.

**Interfaces:** `ROUTES: {method, path, permission | 'any' | 'public'}[]` lists every route from Tasks 6–19.

- [ ] **Step 1:** Write a table-driven test. For every route × {admin, hr, finance, viewer}, send a minimal valid request and assert that the status is **not** 403 when `ROLE_GRANTS[role]` includes the permission, and **is** 403 otherwise. Also add a guard test that fails if the Nest router has any route missing from `ROUTES` (enumerate via `app.getHttpAdapter().getInstance()._router` or a discovery service).
- [ ] **Step 2:** Run it. Expected: PASS. A failure here means a real permission bug; fix it in the owning module.
- [ ] **Step 3:** Run the full backend suite with `npm test && npm run test:e2e`. Expected: all pass. Record the counts in `docs/IMPLEMENTATION_PROGRESS.md`.
- [ ] **Step 4:** Commit: `test(backend): exhaustive RBAC matrix`.

## Phase D: Frontend integration

### Task 21: API client, data hook, proxy and frontend test setup

**Files:** Create `lib/api.js`, `lib/useApi.js`, `lib/permissions.js`, `vitest.config.mjs`, `tests/unit/api.test.js`, `.env.local.example`; Modify `next.config.mjs` (rewrite `/api/v1/:path*` → `${process.env.API_ORIGIN ?? 'http://localhost:4000'}/api/v1/:path*`, plus security headers including CSP `img-src 'self' data: blob:` and `font-src`/`style-src` allowing `fonts.googleapis.com` / `fonts.gstatic.com`) and `package.json` (devDeps `vitest @vitejs/plugin-react @testing-library/react @testing-library/user-event jsdom`; script `test` = `node --test tests/*.test.js && vitest run`).

**Interfaces (produced):**
- `class ApiError extends Error {status, code, fields, problems}`.
- `api.get(path, params?)`, `api.post(path, body?, {idempotencyKey?}?)`, `api.patch(path, body)`, `api.put(path, blob, contentType)`, `api.del(path)`. Each returns the parsed `{data, meta}` and throws `ApiError`. Network failures throw `ApiError{status:0, message:'Could not reach the server. Check your connection and try again.'}`.
- `setAccessToken(t)`, `getAccessToken()`, `onSessionEnded(cb)`.
- `refreshSession(): Promise<{accessToken,user}|null>` runs inside `navigator.locks.request('kafala-refresh', …)`. A tab that obtains the lock right after another tab's refresh may reuse that result: the result is broadcast via `BroadcastChannel('kafala-auth')` with a 10 s freshness window.
- On a 401 from any non-auth call: call `refreshSession()` once, then retry the original request once. If it still fails, call `onSessionEnded`.
- `useApi(path|null, params?) → {data, meta, error, loading, reload}`. A `null` path means skip. Params are serialised stably. A fetch is aborted on unmount or when params change.
- `PERMS` mirrors the backend keys.

- [ ] **Step 1:** Write `tests/unit/api.test.js` (mock `fetch`):
  - A 401 followed by a successful refresh retries the original request with the new token, and the caller gets the data (Review Focus 5).
  - A 401 followed by a failed refresh calls `onSessionEnded` once.
  - Two concurrent 401s produce exactly one refresh call (Review Focus 1; mock `navigator.locks` with a real mutex).
  - A network error gives `ApiError.status === 0`.
  - A 400 envelope maps to `err.fields`.
  - `idempotencyKey` is sent as the `Idempotency-Key` header.
  - The refresh request has the `X-Requested-With: kafala` header and `credentials: 'include'`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS (`npx vitest run tests/unit/api.test.js`). Also run `node --test tests/*.test.js` (the old tests are still green).
- [ ] **Step 5:** Commit: `feat(web): API client with refresh-lock, data hook, dev proxy, CSP`.

### Task 22: Session, auth gate and auth pages

**Files:** Modify `components/StoreProvider.jsx`, `components/Shell.jsx`, `app/layout.js`, `components/ui.jsx` (`Avatar` uses only `worker.photoUrl`); Create `app/login/page.js`, `app/forgot-password/page.js`, `app/reset-password/page.js`, `app/account/page.js`, `tests/unit/shell.test.jsx`.

**Interfaces:**
- **Consumes:** Task 21 API.
- **Produces:** `useStore()` returns `{t, lang, setLang, money, notify, session:{user}|null, sessionReady:boolean, can(perm):boolean, login(email,pw), logout(), logoutAll(), settings, nationalities, company}`. `db` is removed.
  - `setLang` persists via `PATCH /auth/me/preferences` when logged in, and via localStorage otherwise.
  - `money(v)` is unchanged.
  - `settings`, `nationalities` and `company` load once after login.

**Behaviour:**
- The public paths (`/login`, `/forgot-password`, `/reset-password`) render without the sidebar.
- Any other path waits for `sessionReady`. Without a session it redirects to `/login?next=<path>`. With `mustChangePassword` it redirects to `/account?first=1`.
- **Nav:**
  - Users and Audit appear only with `users:manage` / `audit:read`.
  - The nationality links come from `nationalities`.
  - `/worker/*` marks "All Workers" active.
  - The drawer closes on Escape.
- **Header:** adds the user's full name, a translated role label and a Logout button next to the language switch.

- [ ] **Step 1:** Write `tests/unit/shell.test.jsx`:
  - With no session, the Shell redirects to `/login?next=/finance` (mock `next/navigation`).
  - A viewer session renders no "Users" link.
  - An admin session renders it.
  - Escape closes the drawer.
  - On `/worker/W01`, "All Workers" has `aria-current="page"`.
  - `<Avatar worker={{name:'x', photoUrl:null, photo:'https://evil.example/x.png'}}>` renders the SVG fallback, not an `<img>` (Review Focus 6).
- [ ] **Step 2:** FAIL → **Step 3:** implement, using the `Card`, `Field`, `Button`, `inputClass` primitives. The login card is centred on a `brand-900` side panel with the Saudi flag and company name. Copy: "Sign in", "Email", "Password", "Forgot password?", "Signing in…". → **Step 4:** PASS.
- [ ] **Step 5:** Manual check: start db, backend and web; log in as the seeded admin, change the password, then log out. Commit: `feat(web): login, session gate, account and password reset pages`.

### Task 23: Shared list and form primitives

**Files:** Modify `components/ui.jsx`, `components/forms.jsx` (the `useForm` part and `Footer`); Create `tests/unit/forms.test.jsx`.

**Interfaces (produced):**
- `<Pagination meta onPage />` renders "Previous · Page x of y · Next", translated, and is hidden when there is only 1 page.
- `<LoadingState />` uses the existing "Loading records…" style.
- `<ErrorState error onRetry />` shows the translated `error.message` and a "Try again" button.
- `useForm` gains `pending`, `setServerErrors(apiError)` (maps `fields` to field errors, focuses the first invalid field, and toasts `message` when no field matches), and `submit(validate, asyncDone)`. `submit` awaits `asyncDone`, ignores re-entry while pending, and keeps the values when it fails.
- `Footer` disables Save while pending and shows "Saving…".

- [ ] **Step 1:** Write `tests/unit/forms.test.jsx`:
  - A double click on Save calls `asyncDone` exactly once (Review Focus 2).
  - A server error `{fields:{iqama:'Another worker already has this Iqama number.'}}` shows under the Iqama input and, with `lang='ar'`, displays the Arabic string (Review Focus 4; the Arabic is added in Task 33, so this assertion uses the dictionary key's presence).
  - Typed values survive a rejected `asyncDone`.
  - `Pagination` with `{page:2,pageSize:20,total:45}` shows "Page 2 of 3".
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): pagination, loading/error states, pending-safe forms`.

### Task 24: Worker directory, card, form and nationality pages

**Files:** Modify `components/WorkerDirectory.jsx`, `components/WorkerCard.jsx`, `components/forms.jsx` (`WorkerForm`), `app/nationality/[code]/page.js`; Test `tests/unit/worker-form.test.jsx`.

**Behaviour:**
- **Directory:**
  - Calls `useApi('/workers', {q, nationality, kafalaStatus, sort, page, pageSize:12, archived})`.
  - Search uses a debounce of 300 ms; the placeholder is "Search by name, ID, Iqama or passport".
  - There is a sort select (Name, ID, Iqama expiry, Remaining balance).
  - The `Pagination` control sits below the grid.
  - Admins get a "Show archived" checkbox; archived cards show a "Restore" button.
  - "+ Add new worker" appears only with `workers:create`.
- **Card:** links to `/worker/<code>` and uses `w.plan` from the API (no client recomputation).
- **Nationality page:** resolves the slug through `nationalities`; an unknown slug calls `notFound()`.
- **WorkerForm:**
  - Create → `POST /workers`, then uploads the photo via `PUT /workers/:id/photo` with the existing `shrink()` output converted to a Blob. Edit → `PATCH`.
  - The `amount` field is read-only unless `can('workers:update-amount')`; the `record` select is read-only unless `can('workers:verify')`. Read-only fields are not sent.
  - Server errors are shown via `setServerErrors`.
  - On success it calls `onSaved(worker)`; the parent reloads.
  - After a create, it navigates to the new profile.

- [ ] **Step 1:** Write `tests/unit/worker-form.test.jsx` (mock api):
  - An HR session renders the amount input `readOnly`, and the PATCH body has no `amount` key.
  - An admin session sends `amount`.
  - After a successful create, the router pushes `/worker/W21`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): API-backed worker directory and form`.

### Task 25: Worker profile

**Files:** Modify `app/worker/[id]/page.js`, `components/PaymentTable.jsx`; Create `components/ExpenseTable.jsx` (extracted from `app/finance/page.js`'s expense table so both pages use it).

**Behaviour:**
- Loads `useApi('/workers/'+id)`.
- 404 → the existing "Worker not found." card.
- "Delete worker" becomes "Archive worker" (`workers:archive`). The confirm text is "This hides the worker from lists and totals. Payments and expenses are kept. An administrator can restore it." The worker is restored from the directory.
- Profile PDF calls `exportProfilePdf(worker, {company})` (Task 30 signature; `company` comes from the store).
- Buttons are gated by `can()`.
- **New cards:**
  - "Company-side expenses": `ExpenseTable` for `workerId`.
  - "Activity": `GET /workers/:id/activity`, showing at, actor, summary.
- **PaymentTable:**
  - Takes `{query}` and loads `/payments` itself with pagination.
  - The row actions "Edit" (opens `PaymentForm` in edit mode) and "Void" (Confirm with a required reason input; message "The balance will go back up by {v}.") replace "Delete". They are gated by `payments:update` and `payments:void`.
  - There is a "Show voided" checkbox. Voided rows are shown with `line-through` and a `Badge status="Voided"` (add a `Voided` tone using the existing red tone).

- [ ] **Step 1:** Write `tests/unit/payment-table.test.jsx`:
  - A Finance session shows Edit and Void.
  - A Viewer session shows neither.
  - Void with an empty reason shows the field error "Enter a reason." and makes no API call.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): API-backed worker profile with archive, expenses and activity`.

### Task 26: Kafala page

**Files:** Modify `app/kafala/page.js`.

**Behaviour:** The status buttons keep their counts, taken from `/dashboard` `byKafalaStatus`. The table uses `useApi('/workers', {kafalaStatus, q, page, pageSize:20, sort})`, with a search box and Pagination. Edit opens `WorkerForm` (gated by `workers:update`). "Charged to worker" stays the literal 0 (policy display, spec §1).

- [ ] **Steps:** implement; verify manually that filtering Pending shows 5 rows with sample data; that Edit → Completed without a transfer date shows the field error from the server; and that a Viewer sees no Edit. Commit: `feat(web): API-backed Kafala management`.

### Task 27: Financial management page and money forms

**Files:** Modify `app/finance/page.js`, `components/forms.jsx` (`AmountForm`, `PaymentForm`, `ExpenseForm`).

**Behaviour:**
- **KPIs** come from `/dashboard` totals.
- **Installment table:** `useApi('/workers', {q, page, pageSize:20, sort})` with a search box and Pagination. The plan string is built from `w.plan`.
- **AmountForm:** the preview uses `plan()` from `lib/finance.js` with `settings.installmentAmount` (add an optional third parameter `installment = MONTHLY` to `plan()`; the existing tests are unchanged). Save calls `PATCH /workers/:id/amount`.
- **PaymentForm:**
  - `mode: 'create'|'edit'`. Create generates `crypto.randomUUID()` once per dialog open as the `idempotencyKey`.
  - The date `max` is today.
  - The worker's remaining balance is shown, and the amount defaults to the next due amount.
- **ExpenseForm:**
  - `mode: 'create'|'edit'`. The worker select is replaced by a searchable select: an input calls `/workers?q=` with pageSize 10, so it scales past 20 workers.
  - Status is editable.
  - The expenses card uses `ExpenseTable` with filters (category, status) and Pagination.
- **Gating:**
  - "+ Add expense" requires `expenses:create`.
  - Edit requires `expenses:update`.
  - Delete requires `expenses:delete`.
  - "Record payment" requires `payments:create`.
  - "Update amount" requires `workers:update-amount`.

- [ ] **Step 1:** Extend `tests/unit/forms.test.jsx`:
  - `PaymentForm` create sends the same `Idempotency-Key` on a retry after a network error.
  - The `ExpenseForm` edit PATCHes only the changed fields.
  - Extend `tests/finance.test.js`: `plan(12000, [], 5000).months === 3`.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): API-backed financial management, payments and expenses`.

### Task 28: Payment history page

**Files:** Modify `app/payments/page.js`.

**Behaviour:** Worker filter (the same searchable select as Task 27), From/To dates, method filter, and "Show voided". "Total recorded" comes from `meta.totalAmount`. The page renders `PaymentTable` with these query parameters.

- [ ] **Steps:** implement; manually verify that filtering by W01 shows 2 payments totalling SAR 12,000 with sample data. Commit: `feat(web): API-backed payment history`.

### Task 29: Dashboard

**Files:** Modify `app/page.js`, `components/charts.jsx`.

**Behaviour:**
- `useApi('/dashboard', {from, to})`.
- A From/To control sits in the `PageHeader` children (two `type="date"` inputs, default from the API's echo).
- The charts take props from the response instead of reading `db`: `NationalityChart({counts})`, `StatusChart({counts})`, `ProgressChart({rows})`, `MonthlyChart({series})`. `MonthlyChart` defaults the highlighted bar to the last recorded month.
- A new "Paid in period" note on the first KPI card.
- A new "Recent activity" card (at, actor, summary) below the Iqama alerts.
- The sample banner is driven by `hasSampleData` (also exposed through the store for the Shell).

- [ ] **Step 1:** Write `tests/unit/charts.test.jsx`: `MonthlyChart` with 12 series entries renders 12 buttons, and the `aria-live` text shows the last non-projected month by default.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): database-backed dashboard with date range and activity`.

### Task 30: Reports and exports

**Files:** Modify `app/reports/page.js`, `lib/export.js`.

**Interfaces:** `exportExcel(payload)`, `exportPdf(payload)`, `exportProfilePdf(worker, {company})` take the API shapes (`payload` = the `/reports/export-data` response). `planOf` is no longer used: `w.plan` is read instead. Columns and file names are unchanged.

**Behaviour:** The summary table uses `/reports/summary`. The export buttons fetch `export-data` with the selected nationality, then generate the file. Each button is disabled with "Preparing…" while it works.

- [ ] **Step 1:** Write `tests/unit/export.test.js`: `exportExcel` with a 2-worker payload calls `write-excel-file` with 3 sheets named `Workers`, `Payments`, `Company expenses`, and the Workers sheet has 27 columns. Mock the dynamic import.
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS.
- [ ] **Step 5:** Commit: `feat(web): exports from API data`.

### Task 31: Company profile and settings

**Files:** Modify `app/company/page.js`, `app/settings/page.js`; Delete `data/company.js` and `data/seed.js` (the seed now lives in `backend/prisma/sample-data.ts`), and update `tests/finance.test.js` to drop the `seed()` test, which moved to Task 4.

**Behaviour:**
- **Company:** values come from the store's `company`. Admins get an "Edit" button that opens a `Modal` with three fields → `PATCH /company`.
- **Settings:**
  - The Language card saves the preference.
  - The "Backup and import" card is visible only to Admin.
  - "Download backup" downloads from `/admin/backup` (fetch as Blob, then `saveFile`).
  - "Import backup" is a file input. It is enabled only when the dashboard total and archived counts are 0. On 422 it shows the `problems` list in a Modal (path + translated message).
  - "Reset to sample data" is shown only when `settings.sampleResetEnabled`.
  - The privacy note is replaced with "Records are stored on the company server. Only signed-in staff can see them, according to their role."

- [ ] **Steps:** implement; manually verify that an Admin downloads a backup that parses as `version: 2`, and that an HR user sees no Backup card. Commit: `feat(web): API-backed company profile and admin settings`.

### Task 32: Users and audit pages

**Files:** Create `app/users/page.js`, `app/audit/page.js`, `components/UserForm.jsx`.

**Behaviour:**
- **Users:**
  - A table of name, email, role, status and last login, with search, a role filter and Pagination.
  - "+ Add user" opens a Modal and shows the temporary password once with a "Copy" button.
  - The row actions are Edit role, Disable/Enable (Confirm), and "Reset link" (shows the link to copy).
  - The 409 last-admin message is shown as a toast.
- **Audit:** a table of time, actor, action, summary, with filters (entity type, date range) and Pagination. An expandable row shows the `changes` JSON as a key/from/to list.
- Both pages require their permission; a direct visit without it shows "You do not have permission to do this."

- [ ] **Steps:** add `tests/unit/users.test.jsx`: the temporary password is shown once, and it is gone after closing the dialog. Implement; PASS. Commit: `feat(web): user management and audit log pages`.

### Task 33: Translations and the final frontend sweep

**Files:** Modify `lib/ar.js`; Create `tests/unit/i18n.test.js`.

- [ ] **Step 1:** Write `tests/unit/i18n.test.js`:
  - Every `t('…')` literal and every `label="…"` in `app/`, `components/` and `lib/` has an Arabic entry.
  - Every message string literal in `backend/src/**/*.ts` that is passed to an HTTP exception or used as a validation message has an Arabic entry. Find them with a regex over the source, and exclude messages with `<…>` amount interpolation, which are shown as written (Review Focus 4).
  - Role labels `admin`, `hr`, `finance` and `viewer` map to translated names.
- [ ] **Step 2:** Run it. Expected: FAIL, listing the missing keys, including the 4 from the discovery report.
- [ ] **Step 3:** Add the Arabic strings (formal Modern Standard Arabic, consistent with the existing entries).
- [ ] **Step 4:** PASS. Also run `npm test` (all frontend tests) and `npx next build`; expected: build succeeds with no warnings about missing modules.
- [ ] **Step 5:** Commit: `feat(web): complete Arabic coverage including server messages`.

## Phase E: End to end, docs, audit

### Task 34: Playwright end-to-end suite

**Files:** Create `playwright.config.mjs`, `e2e/global-setup.js` (migrate + reset `kafala_e2e`, seed reference + sample + one user per role with known test passwords, `must_change_password=false`, except for a separate `firstlogin` user), `e2e/{auth,roles,workers,finance,expenses,dashboard,reports,admin,i18n}.spec.js`. The Playwright `webServer` starts Nest (with `DATABASE_URL` pointing at `kafala_e2e` and `ALLOW_SAMPLE_RESET=true`) and `next dev` on ports 4100/3100. Never use the dev database.

**Scenarios (each an individual test):**
- **auth:**
  - Login → dashboard.
  - A wrong password shows the message.
  - `firstlogin` is forced to change the password.
  - Logout returns to `/login`.
  - Reload keeps the session.
  - Two tabs reloaded at the same time both stay logged in (Review Focus 1).
  - An expired access token is refreshed transparently mid-form; force it by shortening the JWT TTL to 5 s in the e2e env (Review Focus 5).
- **roles:**
  - Viewer sees no action buttons on `/workers`, `/finance` or `/worker/W01`.
  - HR can add a worker but the amount field is read-only.
  - Finance can record a payment but has no "Edit worker".
  - Calling `POST /api/v1/payments` with the viewer's token (via `page.request`) returns 403.
- **workers:**
  - Search "2000000003" finds W03.
  - Pagination reaches page 2.
  - Adding a worker navigates to W21.
  - A duplicate Iqama shows the field error.
  - Archive, then restore as Admin.
- **finance:**
  - Record a payment of 6000 on W03 and check that the profile's remaining balance drops by 6000 and that the dashboard "Paid" rises.
  - Double-click Save creates one payment (Review Focus 2).
  - Void with a reason restores the balance.
  - Edit a payment's amount.
- **expenses:** HR adds an expense; Finance edits it to Paid and then deletes it.
- **dashboard:** the date range changes "Paid in period"; the Iqama alerts list W14 first.
- **reports:** Excel and PDF downloads have the expected file names and a non-zero size.
- **admin:** download a backup; sample-reset; import into an empty database (run sample-reset, then truncate through a test-only API helper; alternatively assert the 409 message on a non-empty database).
- **i18n:** switch to Arabic, then `dir=rtl`, then a server field error appears in Arabic.

- [ ] **Step 1:** Write the specs. **Step 2:** Run `npm run test:e2e`; fix any real defects in their owning modules, never by weakening a test. **Step 3:** Expected: all pass. Save the HTML report path and the counts in `docs/TESTING_REPORT.md`.
- [ ] **Step 4:** Commit: `test(e2e): full-stack user journeys`.

### Task 35: Developer workflow, documentation and final audit

**Files:** Modify `package.json` (scripts `dev:all` = `concurrently -n db,api,web "docker compose up db" "npm --prefix backend run start:dev" "next dev"`, `test:all`, `test:e2e`), `README.md`; Create `docs/{BACKEND_ARCHITECTURE,DATABASE_SCHEMA,API_DOCUMENTATION,AUTHENTICATION_AND_AUTHORIZATION,DEVELOPMENT_SETUP,TESTING_REPORT,DEPLOYMENT_GUIDE}.md`; finalise `docs/IMPLEMENTATION_PROGRESS.md`.

- [ ] **Step 1:** Write the docs from the code as built:
  - **DATABASE_SCHEMA:** a table per model plus a Mermaid ER diagram.
  - **API_DOCUMENTATION:** every route with its permission, query parameters and examples; link `/api/docs`.
  - **DEPLOYMENT_GUIDE:**
    - target per spec §14.5 (systemd units, Nginx config with HTTPS and `/api/v1` proxy, `REFRESH_COOKIE_SECURE=true`, `NODE_ENV=production`, `prisma migrate deploy`);
    - nightly `pg_dump` cron with a 14-day retention, plus restore steps;
    - a PDPL checklist.
  - **DEVELOPMENT_SETUP:** from a fresh clone, `cp` the env files, `docker compose up -d db`, `npm i` (both), migrate, seed, `npm run dev:all`.
- [ ] **Step 2:** Follow `DEVELOPMENT_SETUP.md` literally in a fresh clone (`git clone . /tmp/claude-1000/s/205924510262/scratchpad/fresh`, using a different `COMPOSE_PROJECT_NAME` and port 5441, then tear down only that stack). Expected: the app runs and admin login works. Fix the docs until this works.
- [ ] **Step 3:** **Final audit.** Walk through `PROJECT_DISCOVERY_REPORT.md` §14 row by row and record each feature's new status and evidence (test name or manual check) in `IMPLEMENTATION_PROGRESS.md`. Out-of-scope items (spec §2 non-goals) are listed explicitly.
- [ ] **Step 4:** Run `npm run test:all` (backend unit + e2e, frontend unit, Playwright). Expected: all green. Paste the summaries into `TESTING_REPORT.md`.
- [ ] **Step 5:** Commit: `docs: architecture, schema, API, auth, setup, testing, deployment; final audit`.
