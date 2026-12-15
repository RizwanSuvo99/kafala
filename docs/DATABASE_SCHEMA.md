# Database schema

PostgreSQL 16. The schema source is `backend/prisma/schema.prisma`, and the migrations are in `backend/prisma/migrations/`:

- `20261214210316_init`: tables, plus the raw SQL that Prisma cannot express;
- `20261214210514_code_padding`: the `next_code()` function.

Table and column names are snake_case. The Prisma model fields are camelCase.

Database-level features that are not visible in the Prisma schema:

- Extensions `citext` (case-insensitive user email) and `pg_trgm`.
- Sequences `worker_code_seq`, `payment_code_seq` and `expense_code_seq`, and `next_code(prefix, seq, width)`. That
  function pads to at least `width` digits and never truncates: `W01…W99, W100`, `P000001`, `X000001`. Codes are never
  reused.
- Partial unique indexes `workers_iqama_active_key (iqama)` and `workers_passport_active_key (upper(passport))`,
  `WHERE archived_at IS NULL`. Archiving a worker frees both numbers.
- A GIN trigram index `workers_name_trgm_idx` on `lower(name)`.
- CHECK constraints (listed under each table).

## ER diagram

```mermaid
erDiagram
    roles ||--o{ users : "role_id (RESTRICT)"
    roles ||--o{ role_permissions : "CASCADE"
    permissions ||--o{ role_permissions : "CASCADE"
    users ||--o{ refresh_tokens : "CASCADE"
    refresh_tokens |o--o{ refresh_tokens : "replaced_by_id (SET NULL)"
    users ||--o{ password_reset_tokens : "CASCADE"
    users |o--o{ audit_log : "actor_id (SET NULL)"
    nationalities ||--o{ workers : "nationality_code (RESTRICT)"
    workers ||--o| worker_photos : "CASCADE"
    workers ||--o{ payments : "worker_id (RESTRICT)"
    workers ||--o{ expenses : "worker_id (RESTRICT)"
    users |o--o{ workers : "created/updated/verified/archived_by (SET NULL)"
    users |o--o{ payments : "created/updated/voided_by (SET NULL)"
    users |o--o{ expenses : "created/updated_by (SET NULL)"

    users {
        uuid id PK
        citext email UK
        text full_name
        text password_hash
        int role_id FK
        user_status status
        language language
        bool must_change_password
        int failed_login_count
        timestamptz locked_until
        timestamptz last_login_at
        int token_version
    }
    roles {
        int id PK
        text key UK
        text name
    }
    permissions {
        int id PK
        text key UK
        text description
    }
    role_permissions {
        int role_id PK
        int permission_id PK
    }
    refresh_tokens {
        uuid id PK
        uuid user_id FK
        uuid family_id
        text token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        uuid replaced_by_id FK
    }
    password_reset_tokens {
        uuid id PK
        uuid user_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz used_at
    }
    company_profile {
        int id PK
        text name
        text legal_type
        text unified_number
    }
    app_settings {
        int id PK
        numeric installment_amount
        int iqama_alert_days
    }
    nationalities {
        char2 code PK
        text label
        text adjective
        text slug UK
        int sort_order
    }
    workers {
        uuid id PK
        text code UK
        text name
        char2 nationality_code FK
        char10 iqama
        text passport
        date iqama_expiry
        numeric amount
        kafala_status kafala_status
        record_status record_status
        timestamptz archived_at
    }
    worker_photos {
        uuid worker_id PK
        text mime
        bytea data
    }
    payments {
        uuid id PK
        text code UK
        uuid worker_id FK
        numeric amount
        date paid_on
        payment_method method
        text idempotency_key UK
        timestamptz voided_at
    }
    expenses {
        uuid id PK
        text code UK
        uuid worker_id FK
        expense_category category
        numeric amount
        date incurred_on
        expense_status status
        timestamptz deleted_at
    }
    audit_log {
        bigint id PK
        timestamptz at
        uuid actor_id FK
        text action
        text entity_type
        text entity_id
        jsonb changes
    }
```

Unless noted, every table also has `created_at` and `updated_at` (`timestamptz`).

## Enums

| Postgres type | Values (Prisma identifier → wire string) |
|---|---|
| `user_status` | `ACTIVE`, `DISABLED` (wire strings are the same) |
| `language` | `en`, `ar` |
| `gender` | `Male`, `Female` |
| `employment_status` | `Active`, `Pending`, `Expired` |
| `kafala_status` | `Active`, `Pending`, `Expired`, `Completed` |
| `record_status` | `sample`, `entered`, `verified` |
| `payment_method` | `BankTransfer` → `Bank transfer`, `SADAD`, `Cheque`, `Cash` |
| `expense_category` | `GovernmentFee` → `Government fee`, `IqamaRenewal` → `Iqama renewal`, `WorkPermit` → `Work permit`, `MedicalInsurance` → `Medical insurance`, `Other` → `Other expense` |
| `expense_status` | `Paid`, `Planned` |

The mapping lives in `backend/src/common/enums.ts`.

## Tables

### users
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | `gen_random_uuid()` |
| email | citext UNIQUE | case-insensitive |
| full_name | text | |
| password_hash | text | Argon2id |
| role_id | int FK → roles | RESTRICT |
| status | user_status | default ACTIVE |
| language | language | default en |
| must_change_password | bool | default true |
| failed_login_count | int | default 0. Reset on successful login. Lock at 5. |
| locked_until | timestamptz? | set for 15 min at the 5th consecutive failure |
| last_login_at | timestamptz? | |
| token_version | int | incremented to invalidate every access token (logout-all, disable, password change or reset) |

Index: `(role_id)`.

### roles, permissions, role_permissions
- `roles`: `id serial`, `key` UNIQUE (`admin`, `hr`, `finance`, `viewer`), `name`.
- `permissions`: `id serial`, `key` UNIQUE (25 keys, see `AUTHENTICATION_AND_AUTHORIZATION.md`), `description`.
- `role_permissions`: composite PK `(role_id, permission_id)`; both FKs CASCADE; index `(permission_id)`. Seeded from
  `src/roles/permissions.ts`. `seedReference` adds and prunes grants so the table matches the code.

### refresh_tokens
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK → users | CASCADE; indexed |
| family_id | uuid | one family per sign-in; indexed |
| token_hash | text UNIQUE | SHA-256 of the opaque token; the raw token is never stored |
| expires_at | timestamptz | issue time + 7 days |
| revoked_at | timestamptz? | |
| replaced_by_id | uuid? FK → refresh_tokens | successor after rotation; SET NULL |
| user_agent, ip | text? | |

### password_reset_tokens
`id uuid PK`, `user_id FK → users CASCADE` (indexed), `token_hash UNIQUE` (SHA-256), `expires_at` (1 hour), `used_at?`.

### company_profile
A single row (`CHECK id = 1`): `name`, `legal_type` (wire `type`), `unified_number`. Seeded with the supplied company
details.

### app_settings
A single row (`CHECK id = 1`):

- `installment_amount numeric(12,2)`, default 6000, `CHECK > 0`;
- `iqama_alert_days int`, default 90, `CHECK >= 0`.

They are read-only in the UI.

### nationalities
`code char(2) PK` (BD, PK, IN), `label`, `adjective`, `slug UNIQUE`, `sort_order`.

### workers
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| code | text UNIQUE | default `next_code('W', worker_code_seq, 2)` |
| name | text | trigram index on `lower(name)` |
| nationality_code | char(2) FK → nationalities | RESTRICT; indexed |
| age | smallint | `CHECK 18–65` |
| gender | gender | |
| passport | text | stored uppercase; unique among non-archived (`upper(passport)`) |
| iqama | char(10) | `CHECK ~ '^2[0-9]{9}$'`; unique among non-archived |
| iqama_expiry | date | indexed |
| mobile | text | `CHECK ~ '^\+9665[0-9]{8}$'` |
| location, home_address, employer, job_title | text | |
| previous_employer, home_employer | text? | |
| employment_status | employment_status | |
| kafala_status | kafala_status | indexed; `CHECK kafala_status <> 'Completed' OR transfer_date IS NOT NULL` |
| transfer_date | date? | |
| contract_start, contract_expiry | date | `CHECK contract_expiry > contract_start` |
| amount | numeric(12,2) | future Kafala amount; `CHECK 0–10,000,000` |
| photo_url | text? | unused; photos live in `worker_photos` |
| record_status | record_status | default `entered` |
| verified_by_id, verified_at | uuid? FK → users, timestamptz? | set when an admin verifies the record |
| archived_at, archived_by_id | timestamptz?, uuid? FK → users | archived rows are excluded from lists, totals, dashboard and reports |
| created_by_id, updated_by_id | uuid? FK → users | SET NULL |

### worker_photos
`worker_id uuid PK/FK → workers CASCADE` (one-to-one), `mime`, `data bytea`. The JPEG/PNG/WebP magic bytes are checked, and
the size is limited by the application: 150 KB per upload. There is no DB CHECK on size. Served by
`GET /workers/:id/photo`, with auth.

### payments
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| code | text UNIQUE | `P000001…` |
| worker_id | uuid FK → workers | RESTRICT |
| amount | numeric(12,2) | `CHECK > 0` |
| paid_on | date | must not be after today (Asia/Riyadh); app-enforced |
| method | payment_method | |
| reference, note | text? | |
| idempotency_key | text? UNIQUE | lower-case UUID from the `Idempotency-Key` header |
| voided_at, voided_by_id, void_reason | | voided payments do not count towards paid or remaining |
| created_by_id, updated_by_id | uuid? FK → users | |

Indexes: `(worker_id, paid_on)`, `(paid_on)`.

### expenses
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| code | text UNIQUE | `X000001…` |
| worker_id | uuid FK → workers | RESTRICT; indexed |
| category | expense_category | |
| amount | numeric(12,2) | `CHECK > 0` |
| incurred_on | date | indexed |
| status | expense_status | |
| note | text? | |
| deleted_at | timestamptz? | soft delete |
| created_by_id, updated_by_id | uuid? FK → users | |

### audit_log
Append-only. It has no `created_at` or `updated_at`: `at` is the creation time and rows are never updated.

| Column | Type | Notes |
|---|---|---|
| id | bigserial PK | |
| at | timestamptz | default now(); indexed |
| actor_id | uuid? FK → users | SET NULL |
| action | text | e.g. `worker.updated`, `payment.voided`, `auth.login_failed` |
| entity_type, entity_id | text? | indexed together |
| summary | text? | English |
| changes | jsonb? | before/after of changed fields. Keys matching `/password\|token\|hash\|photo/i` are dropped, recursively. |
| ip | text? | |

Actions written: `auth.login`, `auth.login_failed`, `auth.logout_all`, `auth.password_changed`,
`auth.password_change_failed`, `auth.password_reset`, `auth.password_reset_requested`, `auth.refresh_reuse`,
`user.created`, `user.updated`, `user.status_changed`, `user.reset_link_created`, `user.preferences_updated`,
`company.update`, `worker.created`, `worker.updated`, `worker.amount`, `worker.archived`, `worker.restored`,
`worker.photo_updated`, `worker.photo_removed`, `payment.created`, `payment.updated`, `payment.voided`,
`expense.created`, `expense.updated`, `expense.deleted`, `report.export`, `admin.backup`, `admin.import`,
`admin.sample_reset`.

## Roles and databases

- Role `kafala_app`: LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE. It owns all four databases.
- `kafala` (dev), `kafala_test` (backend e2e, reset freely), `kafala_e2e` (Playwright, reset freely), `kafala_shadow`
  (Prisma `migrate dev`).
