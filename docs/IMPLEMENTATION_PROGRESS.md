# Implementation Progress

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 1 | Dedicated Postgres container | done | `docker compose ps`: kafala-postgres healthy on 127.0.0.1:5440; `psql -U kafala_app` => `kafala_app \| f`; 4 DBs owned by kafala_app; other containers unchanged |
| 2 | NestJS skeleton with cross-cutting concerns | done | `cd backend && npm test`: 14 passed (unit); `npm run test:e2e`: 5 passed (health, 404 envelope, helmet, swagger, 429 throttle); `npm run build` clean; RED first (e2e failed before implementation) |
| 3 | Prisma schema and first migration | done | `cd backend && npm test`: 22 passed (unit: enums, filter P2002/23505 mapping); `npm run test:e2e`: 16 passed (11 schema: sequences/codes, partial unique iqama+passport, CHECKs, RESTRICT, date round-trip in Pacific/Kiritimati, real P2002 -> 409 fields; 5 health); RED first (11 failed, no schema); `prisma migrate diff` migrations->schema empty; migrations `init` + `code_padding` applied to kafala and kafala_test |
| 4 | Seeds (reference data, admin, sample data) | done | `cd backend && npm test`: 28 passed; `npm run test:e2e`: 20 passed (4 new seed tests: grants per spec 6, seedReference idempotent 4/25/3/1/1, admin create-once, sample 20/41/5 + sums 644500/246000 + W01-W20 + next seq 21 + second run rejects); RED first (module not found); `npm run db:seed` and `db:seed:sample` run on dev `kafala`, admin password printed once |
| 5 | Installment plan service (finance) | done | `cd backend && npm test`: 35 passed (7 new computePlan: brief cases, installment 5000, Decimal/string no drift, overpay); `npm run test:e2e`: 24 passed (4 new PlanService: voided ignored, settings installment, grouped forWorkers, NotFound); RED first (module not found); `npm run build` clean |
| 6 | Authentication (login, tokens, sessions) | done | `cd backend && npm test`: 48 passed (incl. TRUST_PROXY / LOGIN_THROTTLE_LIMIT env parsing; 11 token.service: hash-only storage, rotate/link, expiry, 10 s grace same successor, concurrent share, reuse revokes family + audit, logout no reuse audit, GraceCache ttl/LRU); `npm run test:e2e`: 55 passed (31 auth, incl. fix round 2: change-password re-checks lock + token_version under row lock (401/423, hash unchanged), TRUST_PROXY honours X-Forwarded-For only when set; fix round 1: atomic failure counter under 8 parallel logins, lock expiry restarts count, change-password lockout ends session + `auth.password_change_failed`, 423 while locked, same-password rejected, 429 on login/change-password via LOGIN_THROTTLE_LIMIT; cookie flags, enumeration-safe 401, 423 lockout + expiry via FakeClock, disabled, 403 without X-Requested-With, rotation, grace 200 same successor, reuse after 10 s revokes family, logout, logout-all tv bump, PASSWORD_CHANGE_REQUIRED then 200, audit rows); RED first (module not found); mutation check GRACE_WINDOW_MS=0 fails the grace test; `npm run build` + `npm run lint` clean |
| 7 | Password reset | done | `cd backend && npm run test:e2e`: 12 new password-reset tests (unknown/disabled no mail, known mails once with `token=` link + audit, reset works and clears lockout/mustChange, reuse 400 with `fields.token`, expired via FakeClock 400, weak password keeps token, old access/refresh tokens die, other outstanding tokens invalidated, `createResetLink`, 429 after 5/min); RED first (module not found); `npm test`, build, lint clean. Mailer: ConsoleMailer, SmtpMailer (nodemailer) when `SMTP_URL`; env `APP_URL`, `SMTP_URL`, `MAIL_FROM` |
| 8 | Permissions guard | done | `@RequirePermissions()` + global `PermissionsGuard` (second APP_GUARD after JwtAuthGuard, uses req.user.permissions, getAllAndMerge = all required, `@Public()` skips; 403 `FORBIDDEN` 'You do not have permission to do this.'); `GET /roles` (`users:manage`); 6 guard unit tests + 3 roles e2e; `seedReference` now prunes dropped grants/permissions (test added) |
| 9 | Audit log | done | `cd backend && npm test`: 58 passed (3 new diff: changed-only, drops password/token/hash/photo keys, Decimal/Date serialised); `npm run test:e2e`: 78 passed (4 new audit: rollback leaves no row, GET /audit 403 HR / 200+paging Admin + filters, from/to by Riyadh day, recent scopes); RED first (module not found); auth writes refactored to `AuditService.record`; lint + tsc clean |
| 10 | Users management | done | `GET/POST /users`, `PATCH /users/:id`, `/status` (disable bumps token_version + revokes refresh tokens), `/reset-password-link`, `PATCH /auth/me/preferences`; last-admin rule under row lock; users_email_key mapped to fields.email. `npm run test` 59 pass, `npm run test:e2e` 11 users tests (89 total) pass, lint clean |
| 11 | Company, settings, nationalities | done | `GET /company`, `PATCH /company` (`company:update`, audited `company.update` with diff, trims, `unifiedNumber` `^7\d{9}$`), `GET /settings` (`installmentAmount` as number, `sampleResetEnabled` = not production and ALLOW_SAMPLE_RESET), `GET /nationalities` (ordered); `SettingsModule` is @Global, PlanService now uses `SettingsService.get(tx)`. `cd backend && npm test`: 64 passed; `npm run test:e2e`: 10 new reference tests (all roles GET, 403 non-admin PATCH, audit, 400 fields, ordering); RED first (404s); lint + tsc clean |
| 12 | Workers | done | `cd backend && npm run test:e2e`: 115 e2e pass across 11 files (incl. 16 new in workers.e2e-spec: pagination 20/4 pages, search, filters, iqamaStatus in SQL, remaining sort, validation messages, 403/409 field errors, code never reused, verified→entered, archive/restore + conflict, viewer 403, audit rows, activity); RED first (16 failed, 404); `npm test` 64 pass; lint + tsc clean. Archived view needs `workers:restore` |
| 13 | Worker photos | done | `npm run test` 66 passed (13 files, incl. sniffImage unit); `npm run test:e2e` 125 passed incl. photos.e2e-spec (7 tests); lint clean |
| 14 | Update Kafala amount | done | `PATCH /workers/:id/amount` (`workers:update-amount`): FOR UPDATE, 400 `fields.amount` 'Amount cannot be lower than the SAR <paid> already paid.' (shared `belowPaid` helper with PATCH), 409 archived, unchanged = 200 no audit, audits `worker.amount`. `cd backend && npm run test:e2e`: 131 passed (6 new amount tests); `npm test` 66 passed; lint + tsc clean; RED first (6 failed, 404) |
| 15 | Payments | done | `cd backend && npm run test:e2e`: 142 e2e pass across 14 files (11 new in payments.e2e-spec: create + plan.paid + audit, overpay message, field validation, Riyadh future-date with frozen clock, Idempotency-Key replay/409/400 + concurrent same key, two parallel 6000 -> one 201 + one 400, void/includeVoided, edit rules (voided/archived 409), 403s, list filters/sort/q escaping/totalAmount); RED first (11 failed, 404); `npm test` 66 pass; lint + tsc clean |
| 16 | Expenses | pending | |
| 17 | Dashboard aggregates | pending | |
| 18 | Reports | pending | |
| 19 | Admin backup, import and sample reset | pending | |
| 20 | RBAC matrix test | pending | |
| 21 | API client, data hook, proxy and frontend test setup | pending | |
| 22 | Session, auth gate and auth pages | pending | |
| 23 | Shared list and form primitives | pending | |
| 24 | Worker directory, card, form and nationality pages | pending | |
| 25 | Worker profile | pending | |
| 26 | Kafala page | pending | |
| 27 | Financial management page and money forms | pending | |
| 28 | Payment history page | pending | |
| 29 | Dashboard | pending | |
| 30 | Reports and exports | pending | |
| 31 | Company profile and settings | pending | |
| 32 | Users and audit pages | pending | |
| 33 | Translations and the final frontend sweep | pending | |
| 34 | Playwright end-to-end suite | pending | |
| 35 | Developer workflow, documentation and final audit | pending | |

Note: `docker/postgres-init/01-init.sh` runs only on first volume initialisation. To change passwords later use `ALTER ROLE kafala_app PASSWORD '...'` (and update `.env`).
