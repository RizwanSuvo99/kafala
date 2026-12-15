# API documentation

- **Base URL:** `/api/v1`. In development the API is at `http://localhost:4000/api/v1`; the web app proxies the same path
  at `http://localhost:3000/api/v1`.
- **Interactive docs (Swagger UI):** `/api/docs`, e.g. http://localhost:4000/api/docs. It is off in production unless
  `SWAGGER=true`.

The 48 routes below are the complete list. The RBAC matrix test (`backend/test/rbac-matrix.e2e-spec.ts`) fails if the
router and `backend/test/helpers/routes.ts` ever disagree.

## Conventions

**Authentication.** Send `Authorization: Bearer <accessToken>` on every route that is not marked *public*. A missing,
invalid or expired token gets
`401 { error: { status: 401, code: 'UNAUTHORIZED', message: 'Your session has ended. Please sign in again.' } }`.

- **Must change password.** While the user must change their password, every route except `GET /auth/me`,
  `PATCH /auth/me/preferences`, `POST /auth/change-password` and `POST /auth/logout` returns
  `403 { code: 'PASSWORD_CHANGE_REQUIRED' }`.
- **Missing permission:** `403 'You do not have permission to do this.'`.

**Envelope.**

```json
{ "data": { } }
{ "data": [ ], "meta": { "page": 1, "pageSize": 20, "total": 41, "sort": "-date" } }
{ "error": { "status": 400, "code": "BAD_REQUEST", "message": "Please correct the highlighted fields.",
             "fields": { "iqama": "An Iqama number has 10 digits and starts with 2." } } }
```

`message` and the `fields` values are the English strings that the frontend dictionary (`lib/ar.js`) translates. The
error codes are:

- `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`;
- `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `UNPROCESSABLE_ENTITY`, `TOO_MANY_REQUESTS`;
- `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`;
- `PASSWORD_CHANGE_REQUIRED`, `IMPORT_INVALID`.

**List queries.**

- `page`: 1-based, default 1.
- `pageSize`: default 20, max 100.
- `sort`: `field` ascending or `-field` descending. An unknown field gets a 400 with `fields.sort`.
- `q`: search text, at most 200 characters.
- Named filters, listed per route.

Unknown query or body properties are rejected with a 400.

**Body errors.** A JSON body over the default limit gets `413 PAYLOAD_TOO_LARGE` "The request is too large."; malformed
JSON gets `400 BAD_REQUEST` "The request body is not valid JSON." The photo upload (150 KB) and `POST /admin/import`
(20 MB) keep their own limits and messages.

**Values.**

- Dates are `YYYY-MM-DD`, and money is a JSON number in SAR with at most 2 decimals.
- Enum strings: `kafalaStatus` `Active|Pending|Expired|Completed`; `employmentStatus` `Active|Pending|Expired`;
  `gender` `Male|Female`; `method` `Bank transfer|SADAD|Cheque|Cash`; `category`
  `Government fee|Iqama renewal|Work permit|Medical insurance|Other expense`; expense `status` `Paid|Planned`;
  `record` `sample|entered|verified`; `iqamaStatus` `Valid|Expiring soon|Expired`.
- `:idOrCode` accepts a uuid or a code (`W03`, `P000012`, `X000002`), case-insensitive.

**Rate limits.** See `BACKEND_ARCHITECTURE.md`. Every limit answers `429 TOO_MANY_REQUESTS`.

## Auth

| Method | Path | Access | Body / notes |
|---|---|---|---|
| POST | `/auth/login` | public, 5/min | `{ email, password }` → `200 { accessToken, user }` + `kafala_rt` cookie. Errors: `401 'Email or password is incorrect.'`, `423 'Too many attempts. Try again in 15 minutes.'` |
| POST | `/auth/refresh` | public (cookie) | Header `X-Requested-With: kafala` is required (otherwise 403). Rotates the cookie → `200 { accessToken, user }`. |
| POST | `/auth/logout` | public (cookie) | `X-Requested-With: kafala`. Revokes the token family, clears the cookie → 204. |
| POST | `/auth/logout-all` | signed in | Bumps `token_version` and revokes every refresh token → 204. |
| GET | `/auth/me` | signed in | `{ id, email, fullName, role, permissions[], mustChangePassword, language }` |
| PATCH | `/auth/me/preferences` | signed in | `{ language: 'en'\|'ar' }` → the updated user |
| POST | `/auth/change-password` | signed in, 5/min | `{ currentPassword, newPassword }` (10–128 characters, letters and digits) → 204 + a new refresh cookie. Other sessions end. |
| GET | `/auth/forgot-password` | public | `{ resetEmailEnabled }`: `false` in production without `SMTP_URL` (no email is sent; the page says to ask an administrator). The same for every caller. |
| POST | `/auth/forgot-password` | public, 5/min | `{ email }` → always `202 { ok: true }`. A link is sent only if an active user exists: by SMTP, or written to the log outside production. In production without SMTP nothing is sent or logged. |
| POST | `/auth/reset-password` | public, 5/min | `{ token, newPassword }` → 204. Errors: `400 fields.token 'This reset link is invalid or has expired.'` |

```bash
curl -s -c jar -H 'Content-Type: application/json' \
  -d '{"email":"admin@kafala.local","password":"…"}' http://localhost:4000/api/v1/auth/login
curl -s -b jar -c jar -X POST -H 'X-Requested-With: kafala' http://localhost:4000/api/v1/auth/refresh
```

## Users and roles (`users:manage`)

| Method | Path | Notes |
|---|---|---|
| GET | `/users` | `q` (email or name), `role` (`admin\|hr\|finance\|viewer`), `status` (`ACTIVE\|DISABLED`), `sort` (`email`, `fullName`, `role`, `status`, `lastLoginAt`, `createdAt`; default `fullName`) |
| POST | `/users` | `{ email, fullName, role, password? }` → 201 user. If `password` is omitted, the response includes `temporaryPassword` once (`Cache-Control: no-store`). The new user must change the password at first login. 409 `fields.email` if the email is taken. |
| PATCH | `/users/:id` | `{ fullName?, role? }`. Demoting the last active admin → 409 'At least one active administrator is required.' |
| PATCH | `/users/:id/status` | `{ status: 'ACTIVE'\|'DISABLED' }`. Disabling ends the user's sessions immediately. The last-admin rule applies. |
| POST | `/users/:id/reset-password-link` | → `201 { link }` (one-hour, single-use link; `no-store`). A disabled account → 409. The Users page hides the button for your own account; the API does not block it. |
| GET | `/roles` | Roles with their permission keys |

## Audit (`audit:read`)

| Method | Path | Notes |
|---|---|---|
| GET | `/audit` | `actor` (user uuid), `entityType`, `entityId`, `from`, `to` (days in Asia/Riyadh), `page`, `pageSize`. Always newest first. Items: `{ id, at, action, entityType, entityId, summary, changes, ip, actor: { id, fullName } }` |

## Company, settings, nationalities

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/company` | `company:read` (every role) | `{ name, type, unifiedNumber }` |
| PATCH | `/company` | `company:update` | Any of `name` (2–200), `type` (2–100), `unifiedNumber` (`^7\d{9}$`). An empty or unchanged body returns the current values and writes no audit row. |
| GET | `/settings` | signed in | `{ installmentAmount: 6000, iqamaAlertDays: 90, sampleResetEnabled, resetEmailEnabled, hasSampleData }`. `hasSampleData`: any non-archived worker marked as sample data (the app-wide banner). |
| GET | `/nationalities` | signed in | `[{ code: 'BD', label: 'Bangladesh', adjective: 'Bangladeshi', slug: 'bangladesh' }, …]` in display order |

## Workers

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/workers` | `workers:read` | Filters: `q` (name contains; exact code or Iqama; passport prefix), `nationality` (code), `kafalaStatus`, `employmentStatus`, `iqamaStatus`, `archived=true` (archived only; needs `workers:restore`). `sort`: `code` (default), `name`, `iqamaExpiry`, `amount`, `remaining`. Items include `plan` without the schedule. |
| POST | `/workers` | `workers:create` | The worker fields below → 201. `amount` needs `workers:update-amount` (default 0), and `record` needs `workers:verify` (default `entered`). Duplicate Iqama or passport among active workers → `409 fields.iqama` / `fields.passport`. |
| GET | `/workers/:idOrCode` | `workers:read` | The full worker, with `plan.schedule`. Archived workers are visible to admins only (404 for others). |
| GET | `/workers/:idOrCode/activity` | `workers:read` | `{ audit, payments, expenses }`. `audit` covers `worker.*` events; `changes` and `ip` are stripped without `audit:read`. |
| PATCH | `/workers/:idOrCode` | `workers:update` | Partial worker fields; `null` clears an optional field. Changing `amount` needs `workers:update-amount`, and changing `record` needs `workers:verify`. An edit by a user without `workers:verify` resets a verified record to `entered`. Archived → 409. |
| PATCH | `/workers/:idOrCode/amount` | `workers:update-amount` | `{ amount }`. Below the non-voided paid total → `400 fields.amount 'Amount cannot be lower than the SAR <paid> already paid.'` (checked under a row lock). |
| POST | `/workers/:idOrCode/archive` | `workers:archive` | → 200 worker. Payments and expenses are kept. |
| POST | `/workers/:idOrCode/restore` | `workers:restore` | → 200. 409 with a field error if the Iqama or passport has been reused since. |
| GET | `/workers/:idOrCode/photo` | `workers:read` | Image bytes (`Cache-Control: private, max-age=86400`) |
| PUT | `/workers/:idOrCode/photo` | `workers:update` | Raw body, `Content-Type: image/jpeg\|png\|webp`, ≤ 150 KB, magic bytes checked → 204 |
| DELETE | `/workers/:idOrCode/photo` | `workers:update` | → 204 |

**Worker fields:**

- Required: `name`, `nationality` (code), `age` (18–65), `gender`, `passport` (stored uppercase), `iqama` (10 digits,
  starting with 2), `iqamaExpiry`, `mobile` (`+9665XXXXXXXX`), `location`, `homeAddress`, `employer`, `jobTitle`,
  `employmentStatus`, `kafalaStatus`, `contractStart`, `contractExpiry` (after the start).
- Optional: `transferDate` (required when `kafalaStatus` is `Completed`), `previousEmployer`, `homeEmployer`, `amount`,
  `record`.

The response adds:

- `id`, `code`, `photoUrl`, `iqamaStatus`;
- `verifiedAt`, `verifiedBy`, `archivedAt`;
- `plan: { amount, months, final, paid, remaining, monthsLeft, nextDue, pct, schedule[] }`.

```bash
curl -s -H "Authorization: Bearer $T" 'http://localhost:4000/api/v1/workers?nationality=PK&sort=-remaining&pageSize=5'
```

## Payments

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/payments` | `payments:read` | `workerId` (uuid or code), `from`, `to`, `method`, `includeVoided=true`, `q` (reference contains or exact code), `sort` `date` (default `-date`) or `amount`. `meta.totalAmount` is the sum of the non-voided matches. Archived workers' payments are excluded (rows and total), except for a `workerId` naming an archived worker when the caller has `workers:restore`. |
| GET | `/payments/:idOrCode` | `payments:read` | 404 for an archived worker's payment without `workers:restore`. |
| POST | `/payments` | `payments:create` | `{ workerId, amount, date, method, reference?, note? }` → 201. Optional header `Idempotency-Key: <uuid>`: a replay returns the stored payment with `Idempotent-Replayed: true`; the same key with a different body or user → 409. Over the remaining balance → `400 fields.amount`; a date after today (Asia/Riyadh) → `400 fields.date`; archived worker → 409. |
| PATCH | `/payments/:idOrCode` | `payments:update` | Any of `amount`, `date`, `method`, `reference`, `note` (the worker cannot change). The balance check excludes this payment. Voided or archived worker → 409. |
| POST | `/payments/:idOrCode/void` | `payments:void` | `{ reason }` (3–300 characters) → 200. Already voided → 409; archived worker → 409 "This worker is archived." (as edit). |

```bash
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"workerId":"W03","amount":6000,"date":"2026-12-05","method":"Bank transfer","reference":"TRX-1"}' \
  http://localhost:4000/api/v1/payments
```

## Expenses

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/expenses` | `expenses:read` | `workerId`, `category`, `status`, `from`, `to`, `sort` `date` (default `-date`) or `amount`. `meta.totalAmount`. Deleted expenses are never listed. Archived workers' expenses are excluded (rows and total), except for a `workerId` naming an archived worker when the caller has `workers:restore`. |
| GET | `/expenses/:idOrCode` | `expenses:read` | 404 for an archived worker's expense without `workers:restore`. |
| POST | `/expenses` | `expenses:create` | `{ workerId, category, amount, date, status, note? }` → 201. Archived worker → 409. |
| PATCH | `/expenses/:idOrCode` | `expenses:update` | Any field except `workerId` (e.g. Planned → Paid). Allowed on an archived worker's expense (ruling: settling an existing company cost does not change the worker's balance; payments, which do, are frozen instead). |
| DELETE | `/expenses/:idOrCode` | `expenses:delete` | Soft delete → 204. Allowed on an archived worker's expense (same ruling). |

## Dashboard and reports

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/dashboard` | `dashboard:read` | `from`, `to` (default: the first day of the month 5 months ago, to today; at most 36 months). Returns `totals { amount, paid, remaining, monthly, withBalance, paidInPeriod }`, `headcount`, `byKafalaStatus`, `progress[]`, `monthly[] { month, value, projected }` (the recorded months in the range, then 6 projected months), `iqamaAlerts[]`, `recentActivity[]` (scoped by role), `hasSampleData`. |
| GET | `/reports/summary` | `reports:read` | One row per nationality, including empty ones: `{ nationality, workers, amount, paid, remaining }` (non-archived workers, non-voided payments) |
| GET | `/reports/export-data` | `reports:export` | `nationality?` (code, case-insensitive) → `{ company, generatedOn, workers (with plan schedules), payments (non-voided), expenses (non-deleted) }`. Audited as `report.export`. |

## Admin

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/admin/backup` | `admin:backup` | Download `backup-YYYY-MM-DD.json`: `{ version: 2, exportedAt, company, settings, workers (incl. archived, photos as data URLs), payments (incl. voided), expenses (incl. deleted) }`. It never contains users, secrets or the audit log. |
| POST | `/admin/import` | `admin:import` | A v1 (browser) or v2 backup, JSON up to 20 MB. The database must have no workers, payments or expenses, otherwise 409. Every record is validated first; any problem → `422 { code: 'IMPORT_INVALID', problems: [{ path, message }] }` and nothing is written. → `201 { workers, payments, expenses }` |
| POST | `/admin/sample-reset` | `admin:sample-reset` | Only when `ALLOW_SAMPLE_RESET=true` and `NODE_ENV` ≠ production (otherwise 403). Replaces all business data with the sample set → counts. |

## Health

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/health` | public | `{ data: { status: 'ok', db: 'up' } }`, or 503 if the database is down |
