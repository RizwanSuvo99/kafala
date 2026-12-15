# Kafala production runbook (kafala.duckdns.org)

The server is a shared VPS that runs several other sites behind one host nginx. Kafala is the seventh site.

| | |
|---|---|
| Directory | `/opt/kafala` (`docker-compose.yml` copied from `app/deploy/`, `.env` chmod 600, `app/` = clone of `RizwanSuvo99/kafala`, branch `main`) |
| Containers | `kafala_web` → `127.0.0.1:3006`, `kafala_api` → `127.0.0.1:4006`, `kafala_postgres` (not published) |
| Volume | `kafala_kafala_pgdata` |
| nginx vhost | `/etc/nginx/sites-available/kafala` (source: `nginx-kafala.conf`); `/api/` → 4006, the rest → 3006 |
| Memory caps | 384m each |
| Backups | `/opt/backups/kafala-db.sh` → `/opt/backups/kafala/`, 06:00 daily, 14 days |

## `.env` (never committed)

```
POSTGRES_PASSWORD=<openssl rand -hex 24>
KAFALA_APP_PASSWORD=<openssl rand -hex 24>
JWT_ACCESS_SECRET=<openssl rand -hex 48>
```

Everything else is set in `docker-compose.yml`. Changing `.env` needs `docker compose up -d api` (restart, no rebuild).
`KAFALA_APP_PASSWORD` is applied only when the volume is first created; to change it later, run `ALTER ROLE` first.

## Update

```bash
cd /opt/kafala
git -C app pull
docker compose build api     # one build at a time: Next.js builds are memory-heavy on this box
docker compose build web
docker compose up -d
```

The API runs `prisma migrate deploy` before it starts. **Never run `prisma db push`.**

## First admin

Created once by the seed; it does nothing if the user exists:

```bash
docker exec kafala_api npx tsx prisma/seed.ts
```

If `SEED_ADMIN_PASSWORD` is unset, it prints a generated password once. The admin must change it at first login.
Do **not** pass `--sample` on the live database.

## Database

```bash
docker exec -it kafala_postgres psql -U postgres -d kafala
/opt/backups/kafala-db.sh                      # manual dump, before any manual change
```

Restore rehearsal:

```bash
docker exec kafala_postgres psql -U postgres -c "CREATE DATABASE restore_test;"
zcat /opt/backups/kafala/<latest>.sql.gz | docker exec -i kafala_postgres psql -U postgres -d restore_test
docker exec kafala_postgres psql -U postgres -d restore_test -c "SELECT count(*) FROM workers;"
docker exec kafala_postgres psql -U postgres -c "DROP DATABASE restore_test;"
```

## Notes

- SMTP is not configured: no reset emails are sent. The forgot-password page tells users to ask an administrator, who
  creates a reset link under Users.
- Sample reset is disabled (`ALLOW_SAMPLE_RESET=false`). Import a backup into the empty database from Settings if needed.
