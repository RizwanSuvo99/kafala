# Authentication and authorization

## Passwords

- Hashed with **Argon2id** (`argon2` library defaults). Only the hash is stored (`users.password_hash`).
- Rule for new passwords: 10–128 characters, with at least one letter and one digit ('Use at least 10 characters, with
  letters and digits.').
- Seeded users and users created by an admin have `must_change_password = true`. Until they change it, the API answers
  `403 PASSWORD_CHANGE_REQUIRED` on everything except `GET /auth/me`, `PATCH /auth/me/preferences`,
  `POST /auth/change-password` and `POST /auth/logout`. The web app sends them to `/account`.
- **The dev admin** (`SEED_ADMIN_EMAIL`, created by `npm run db:seed`) must change its password at first login. The seed
  never resets an existing admin's password.

## Login and lockout

- `POST /auth/login` with `{ email, password }`. An unknown email, a wrong password and a disabled account all answer
  `401 'Email or password is incorrect.'`. An unknown email runs a dummy Argon2 verification, so its timing matches.
- Every failed password check, at login or at change-password, increments `failed_login_count` atomically under a row
  lock. At **5** the account is locked for **15 minutes** (`locked_until`). While it is locked, login answers
  `423 'Too many attempts. Try again in 15 minutes.'`, after the same dummy hashing work. A successful login resets the
  counter.
- **Limitation: there is no time window on the counter.** Failures count since the last successful login (or since the
  last lock expired), not "5 in N minutes". Five wrong passwords spread over weeks lock the account.
- The 423 message reveals that an account exists after 5 attempts. This was accepted with the spec's lock message; the
  `auth` rate limit (5/min/IP) slows enumeration.
- Every success and failure is audited (`auth.login`, `auth.login_failed`).

## Tokens

| | Access token | Refresh token |
|---|---|---|
| Form | JWT HS256 (`JWT_ACCESS_SECRET`), claims `sub`, `role`, `tv` (token_version) | 256-bit opaque random value |
| Lifetime | `JWT_ACCESS_TTL`, default 15 min | 7 days from the **last rotation** |
| Stored | Browser memory only | `kafala_rt` cookie: httpOnly, `SameSite=Strict`, path `/api/v1/auth`, `Secure` when `REFRESH_COOKIE_SECURE=true`. The server stores only its SHA-256 (`refresh_tokens.token_hash`). |

- On every request, `JwtAuthGuard` verifies the JWT and then loads the user. It rejects the token unless the user is
  `ACTIVE` and `tv` equals `token_version`. So disabling a user, "log out everywhere", a password change or a reset
  takes effect on the next request, not when the token expires.
- **Production config checks.** With `NODE_ENV=production` the API refuses to start if `JWT_ACCESS_SECRET` contains
  `CHANGE_ME` or is shorter than 64 characters (`openssl rand -hex 32`), if `REFRESH_COOKIE_SECURE` is not `true`, or
  if `APP_URL` is not `https://`. A copied `.env.example` therefore cannot reach production.
- **Token cleanup.** Expired or long-revoked refresh tokens and used or expired reset tokens are deleted by a nightly
  SQL job (`DEPLOYMENT_GUIDE.md` §7).
- **Rotation.** Each `POST /auth/refresh` revokes the presented token and issues a successor in the same family
  (`replaced_by_id`).
- **Reuse detection.** Presenting an already-rotated token more than 10 s after its rotation revokes the whole family and
  writes `auth.refresh_reuse`.
- **Grace window (two tabs, or a reload during a refresh).** A rotated token presented again within **10 s** returns the
  *same* successor, which is held in an in-memory cache, instead of counting as reuse. The browser also serialises refreshes
  across tabs with the Web Locks API (`kafala-refresh`) and shares the result over a `BroadcastChannel`.
- **Limitation: the grace cache is per process.** The successor is held in memory in one API process, and raw tokens are
  never written to the database. Behind more than one API instance, a second tab whose refresh reaches another instance
  within 10 s is treated as reuse and signs the user out. The deployment target is a single API process.
- **Limitation: the refresh lifetime slides, with no absolute cap.** Every rotation grants a fresh 7 days, so a session
  used at least once a week never has to sign in again. Ending it takes logout, logout-all, a password change or reset,
  or an admin disabling the account.
- **CSRF.** Only `/auth/refresh` and `/auth/logout` read the cookie. They also require the header
  `X-Requested-With: kafala` (otherwise 403), on top of `SameSite=Strict`. Every other route uses the Bearer header.
- **Logout** revokes the presented token's family and clears the cookie. **Logout-all** bumps `token_version` and revokes
  every refresh token of the user.
- On a 429 or 5xx from `/auth/refresh`, the web client keeps the session and retries later. Only a 401 ends it.

## Password change and reset

- `POST /auth/change-password` checks the current password, a failure counting towards the lockout. A failure that
  locks the account also ends every session, as if the session were stolen. On success it sets the new
  hash, bumps `token_version`, revokes all refresh tokens, clears `must_change_password`, and returns 204 with a new
  refresh cookie. The client then calls `/auth/refresh` to get a new access token.
- `POST /auth/forgot-password` always answers 202. For an **active** user, it creates a single-use reset token (SHA-256
  stored, 1 hour) and sends `APP_URL/reset-password?token=…` through the mailer:
  - SMTP when `SMTP_URL` is set;
  - in production without `SMTP_URL`: **nothing is sent and nothing secret is logged** (`DisabledMailer`). The log gets
    one warning at startup and, per request, only "Password reset requested for <email>; no SMTP configured…", never
    the link or the token. `GET /settings` (signed in) and the public `GET /auth/forgot-password` return
    `resetEmailEnabled: false`, and the forgot-password page shows "Ask an administrator for a reset link." The 202
    from `POST /auth/forgot-password` is unchanged, so it still reveals nothing about which emails exist;
  - outside production without `SMTP_URL` (development, tests): the link is written to the API log (`ConsoleMailer`).
- Admins can also create a link from the Users page (`POST /users/:id/reset-password-link`) and hand it over.
- `POST /auth/reset-password` sets the new password and marks the token used. It also invalidates the user's other
  outstanding reset tokens, bumps `token_version`, revokes refresh tokens, and clears the lockout and
  `must_change_password`.

## Authorization (RBAC)

Permissions are rows in `permissions`, granted to roles through `role_permissions`. They are seeded from
`backend/src/roles/permissions.ts` and cannot be edited in the UI. `@RequirePermissions(...)` on a controller or handler
is enforced by the global `PermissionsGuard`. When the class and the handler both name permissions, all of them are
required. Routes without the decorator need only a signed-in user. A missing permission gets
`403 'You do not have permission to do this.'`.

| Permission | Admin | HR | Finance | Viewer |
|---|---|---|---|---|
| `workers:read`, `payments:read`, `expenses:read`, `dashboard:read`, `reports:read`, `reports:export`, `company:read` | ✓ | ✓ | ✓ | ✓ |
| `workers:create`, `workers:update` | ✓ | ✓ | – | – |
| `workers:archive`, `workers:restore`, `workers:verify` | ✓ | – | – | – |
| `workers:update-amount` | ✓ | – | ✓ | – |
| `payments:create`, `payments:update`, `payments:void` | ✓ | – | ✓ | – |
| `expenses:create`, `expenses:update` | ✓ | ✓ | ✓ | – |
| `expenses:delete` | ✓ | – | ✓ | – |
| `users:manage`, `company:update`, `audit:read`, `admin:backup`, `admin:import`, `admin:sample-reset` | ✓ | – | – | – |

Field-level rules inside routes:

- `POST`/`PATCH /workers` reject `amount` without `workers:update-amount` and `record` without `workers:verify`.
- An edit by a user without `workers:verify` resets a verified record to `entered`.
- `GET /workers?archived=true` and archived workers' details need `workers:restore`.
- The same rule covers an archived worker's payments and expenses: they are left out of `GET /payments`,
  `GET /expenses` and their `meta.totalAmount`, and `GET /payments/:id` / `GET /expenses/:id` answer 404, unless the
  caller has `workers:restore` (then a `workerId` filter naming the archived worker, or the id, shows them).
- `GET /company` requires `company:read` (every role holds it).
- `GET /workers/:id/activity` strips `changes` and `ip` without `audit:read`.
- At least one active admin must remain: demoting or disabling the last one → 409.

The route-by-route mapping is in `API_DOCUMENTATION.md` and `backend/test/helpers/routes.ts`. The RBAC matrix e2e test
checks every protected route for every role, plus anonymous access. The frontend hides controls with `can()` from
`lib/permissions.js`, but the backend is the authority.

## Rate limiting and client IP

| Throttler | Limit per IP per minute | Routes |
|---|---|---|
| `default` | `THROTTLE_LIMIT` (100) | all except `/auth/refresh` |
| `auth` | `LOGIN_THROTTLE_LIMIT` (5) | login, change-password, forgot-password, reset-password |
| `refresh` | **3 × `THROTTLE_LIMIT`** (300) | `POST /auth/refresh` only. It is a named throttler, so page loads in many tabs do not exhaust the default budget. |

- **`TRUST_PROXY`** is the number of reverse-proxy hops whose `X-Forwarded-For` is trusted (Express `trust proxy`).
- The default `0` is right when clients connect directly.
- **Behind Nginx, set `TRUST_PROXY=1`.** Otherwise every client appears as the proxy address: all users share one
  throttle bucket (5 logins per minute for the whole company), and audit rows record the proxy IP.
- Never set it higher than the real number of hops. The value must be a number; `true` is rejected, because it would let
  any client spoof its IP.

## Audit

- Security events (`auth.*`, `user.*`) and every business change are written to `audit_log` in the same transaction.
- `changes` holds before/after values. Keys matching `/password|token|hash|photo/i` are removed recursively.
- **Limitation: that SENSITIVE regex is over-broad.** It also drops harmless fields whose names contain those words,
  for example `tokenVersion` or a `photo` size entry. The rule errs on the side of never logging secrets.
- Audit summaries are written in English.

## Other protections

- `helmet` headers on the API. The web app sends a per-request nonce CSP: `img-src 'self' data: blob:`,
  `connect-src 'self'`, `frame-ancestors 'none'`.
- Photos are uploaded as raw bytes, and their magic bytes are checked (JPEG, PNG, WebP). They are served only to
  signed-in users with `workers:read`. Imported photos must be `data:image/(jpeg|png|webp);base64,` URLs.
- Strict DTO validation: unknown fields are rejected, and every message comes from a fixed list. An oversized JSON body
  gets 413 "The request is too large." and malformed JSON gets 400 "The request body is not valid JSON." (never the
  parser's own text).
- The request log records method, path (no query string), status, duration and user id: search terms such as names
  and Iqama numbers never reach it.
- In production the API listens on `HOST=127.0.0.1` by default, so `X-Forwarded-For` can only come from the local
  proxy.
