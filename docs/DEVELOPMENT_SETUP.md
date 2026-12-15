# Development setup

From a fresh clone to a running app: PostgreSQL in Docker, the NestJS API on :4000 and the Next.js app on :3000.

## Prerequisites

- Node.js 22 (tested with 22.22) and npm 10.
- Docker with Compose v2 (`docker compose`).
- `openssl` (for generating secrets).
- Free ports: 5440 (Postgres, bound to 127.0.0.1 only), 4000 (API), 3000 (web).

## 1. Environment files

All three files are git-ignored. Each has an `.example` with placeholders.

```bash
cp .env.example .env                  # Docker: Postgres superuser + kafala_app passwords
cp .env.local.example .env.local      # Next.js: API_ORIGIN (default http://localhost:4000)
cp backend/.env.example backend/.env  # API: database URLs, JWT secret, seed admin, ...
```

Fill in the secrets:

1. In `.env`, set `POSTGRES_PASSWORD` and `KAFALA_APP_PASSWORD` to fresh values (`openssl rand -hex 24` each).
2. In `backend/.env`, replace `CHANGE_ME` in `DATABASE_URL`, `TEST_DATABASE_URL` and `SHADOW_DATABASE_URL` with the
   `KAFALA_APP_PASSWORD` value. The hex output needs no URL-encoding.
3. In `backend/.env`, set `JWT_ACCESS_SECRET` to `openssl rand -hex 32` (at least 32 characters; the API refuses to
   start otherwise).

Leave the other values as they are for development. `SEED_ADMIN_PASSWORD` stays empty, so the seed generates the admin
password. Every variable is described in `backend/.env.example` and in `BACKEND_ARCHITECTURE.md` (Configuration).

## 2. Database container

```bash
docker compose up -d db
docker compose ps          # wait until kafala-postgres is "healthy"
```

On the first start, `docker/postgres-init/01-init.sh` creates the `kafala_app` role (no superuser, no CREATEDB) and four
databases owned by it: `kafala` (dev), `kafala_test` (backend e2e), `kafala_e2e` (Playwright) and `kafala_shadow`
(Prisma's shadow database). The script runs only when the volume is created. To change a password later, use
`ALTER ROLE kafala_app PASSWORD '...'` and update `backend/.env`.

## 3. Install dependencies

```bash
npm install                                   # web app (repo root)
npm --prefix backend install --legacy-peer-deps
```

The backend has always been installed with `--legacy-peer-deps`, to work around npm 10 peer-range problems in the
Nest 12 toolchain, and its lockfile was produced that way. Do not use the flag at the repo root: there it removes packages. The backend `postinstall` runs `prisma generate` (client in `backend/src/generated/prisma`, git-ignored).

## 4. Migrate and seed

```bash
cd backend
npm run db:deploy        # prisma migrate deploy: applies prisma/migrations to the dev database (kafala)
npm run db:seed          # roles, permissions, nationalities, company, settings, first admin
npm run db:seed:sample   # optional: the 20 invented sample workers, 41 payments, 5 expenses
cd ..
```

`db:seed` creates `SEED_ADMIN_EMAIL` (default `admin@kafala.local`). It prints the generated password **once**, so copy
it then. The seed is idempotent: it never resets an existing admin's password. `db:seed:sample` refuses to run if any
worker exists.

When you change `prisma/schema.prisma`, use `npm run db:migrate` (`prisma migrate dev`, uses `kafala_shadow`) to create a
new migration.

## 5. Run everything

```bash
npm run dev:all
```

This runs `docker compose up -d --wait --no-recreate db` and then, under `concurrently`, three processes:

- `db`: the container's log;
- `api`: `nest start --watch` on http://localhost:4000;
- `web`: `next dev` on http://localhost:3000.

`--no-recreate` reuses a container that is already running instead of replacing it. Ctrl+C stops the API and the web
app. The database container keeps running; stop it with `docker compose stop db`.

Open http://localhost:3000. You are sent to `/login`. Sign in with the seeded admin. The first sign-in requires a
password change: 10 to 128 characters, with letters and digits.

- Swagger UI: http://localhost:4000/api/docs (it is off in production unless `SWAGGER=true`).
- Health: http://localhost:4000/api/v1/health returns `{"data":{"status":"ok","db":"up"}}`.
- Password reset links are written to the API log unless `SMTP_URL` is set (development only; production never logs them).

You can also run the parts separately: `docker compose up -d db`, `npm --prefix backend run start:dev`, `npm run dev`.

## Tests

```bash
npm run test:all
```

This runs backend unit tests, backend e2e (`kafala_test`, migrated automatically), frontend unit tests, and Playwright
(`kafala_e2e` on ports 3100/4100/4101), one after another. Stop `npm run dev:all` first: Next 16 allows only one
`next dev` per project directory. Install the Playwright browser once with `npx playwright install chromium`. See
`TESTING_REPORT.md` for details.

## Running a second, separate stack

`docker-compose.yml` reads the container name, host port and volume name from the environment. The defaults are the dev
stack (`kafala-postgres`, 5440, `kafala_pgdata`). To run another checkout next to it without sharing data, add these to
**that checkout's** `.env`:

```bash
COMPOSE_PROJECT_NAME=kafala_fresh
KAFALA_DB_CONTAINER=kafala-fresh-postgres
KAFALA_DB_PORT=5441
KAFALA_DB_VOLUME=kafala_fresh_pgdata
```

Use port 5441 in that checkout's `backend/.env` URLs. Before `up`, run `docker compose config` and check that every
name differs from the dev stack. Tear it down only from inside that checkout, with `docker compose -p kafala_fresh down -v`.

## Troubleshooting

- **The API exits with "Invalid environment configuration"**: a required variable in `backend/.env` is missing or
  invalid. The message names it.
- **`P1000` authentication failed**: the `backend/.env` password does not match `KAFALA_APP_PASSWORD`. Remember that
  the init script only ran when the volume was first created.
- **The web app shows a network error on login**: the API is not running, or `API_ORIGIN` in `.env.local` is wrong.
  Restart `next dev` after changing it.
- **Playwright fails to start `next dev`**: another `next dev` is running from this directory, or port 3100, 4100 or
  4101 is taken.
