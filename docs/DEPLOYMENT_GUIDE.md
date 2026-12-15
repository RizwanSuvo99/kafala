# Deployment guide

This guide covers the target from spec §14.5: **one Linux server**.

- PostgreSQL 16 runs in Docker, bound to localhost only.
- The NestJS API and the Next.js app run as Node.js processes under systemd.
- Nginx terminates HTTPS on one domain and routes `/api/v1` straight to Nest. Production therefore does not depend on the
  Next.js rewrite.

The examples use `kafala.example.com`, the user `kafala` and the directory `/srv/kafala`. Change them to suit.

```
Internet ──443──► Nginx ──/api/v1/*──► Nest 127.0.0.1:4000 ──► Postgres 127.0.0.1:5440 (Docker)
                        └─/*────────► Next 127.0.0.1:3000
```

## 1. Server preparation

- Install Node.js 22 LTS, Docker with the Compose plugin, Nginx and certbot.
- Create a system user that has no login shell and owns `/srv/kafala`.
- Firewall: allow only 22, 80 and 443. Postgres, 3000 and 4000 stay on 127.0.0.1.

```bash
sudo useradd --system --home /srv/kafala --shell /usr/sbin/nologin kafala
sudo mkdir -p /srv/kafala && sudo chown kafala: /srv/kafala
sudo -u kafala git clone <repo-url> /srv/kafala/app
```

## 2. Secrets and configuration

Create the three env files from their `.example`s, readable only by `kafala` (`chmod 600`). Generate every secret fresh
on the server (`openssl rand -hex 32`). Never copy them from a development machine.

`/srv/kafala/app/.env` (Docker):
```
POSTGRES_PASSWORD=<openssl rand -hex 24>
KAFALA_APP_PASSWORD=<openssl rand -hex 24>
```

`/srv/kafala/app/backend/.env`:
```
NODE_ENV=production
DATABASE_URL=postgresql://kafala_app:<KAFALA_APP_PASSWORD>@127.0.0.1:5440/kafala
JWT_ACCESS_SECRET=<openssl rand -hex 32>
REFRESH_COOKIE_SECURE=true
CORS_ORIGINS=https://kafala.example.com
APP_URL=https://kafala.example.com
APP_TIMEZONE=Asia/Riyadh
ALLOW_SAMPLE_RESET=false
PORT=4000
HOST=127.0.0.1
TRUST_PROXY=1
SMTP_URL=smtps://user:pass@smtp.example.com:465
MAIL_FROM="Kafala <no-reply@kafala.example.com>"
SEED_ADMIN_EMAIL=admin@example.com
SEED_ADMIN_PASSWORD=
```

- `NODE_ENV=production` disables Swagger (set `SWAGGER=true` only if needed) and sample reset.
- With `NODE_ENV=production` the API refuses to start, with one error line per problem, when:
  - `JWT_ACCESS_SECRET` still contains `CHANGE_ME` (the `.env.example` value) or is shorter than 64 characters
    (`openssl rand -hex 32` prints 64 hex characters);
  - `REFRESH_COOKIE_SECURE` is not `true`;
  - `APP_URL` does not start with `https://`.
- `HOST` is the interface the API listens on. It defaults to `127.0.0.1` when `NODE_ENV=production`, so only Nginx on
  the same server can reach port 4000 and nobody can call it directly with a forged `X-Forwarded-For`. Outside
  production it defaults to every interface. Set it explicitly only if the proxy runs on another host (and firewall it).
- `TRUST_PROXY=1` gives per-client rate limits and real IPs in the audit log behind one Nginx.
- Without `SMTP_URL`, production sends **no** password-reset email and never writes the link or the token to the log.
  The API logs one warning at startup, and each request logs only "Password reset requested for <email>; no SMTP
  configured". The forgot-password page then says "Ask an administrator for a reset link."; an admin creates one under
  Users (`POST /users/:id/reset-password-link`). Outside production the link is written to the log for development.
- `TEST_DATABASE_URL` and `SHADOW_DATABASE_URL` are not needed in production.

`/srv/kafala/app/.env.local`: `API_ORIGIN=http://127.0.0.1:4000`. This is only used if a request reaches Next's
rewrite; Nginx normally routes `/api/v1` itself.

## 3. Database

```bash
cd /srv/kafala/app
docker compose up -d db          # kafala-postgres on 127.0.0.1:5440, volume kafala_pgdata, restart: unless-stopped
docker compose ps                # wait for "healthy"
```

The init script creates `kafala_app` (not a superuser) and the databases. Only `kafala` is used in production. The test
databases are created as well, but they stay empty.

## 4. Build and migrate

```bash
cd /srv/kafala/app
npm ci && npm run build                                   # Next.js production build
cd backend
npm ci --legacy-peer-deps                                 # dev dependencies are needed for nest build and the prisma CLI
npm run build                                             # dist/
NODE_ENV=production npx prisma migrate deploy             # = npm run db:deploy; never "migrate dev" in production
npm run db:seed                                           # first deploy only: reference data + first admin
```

`db:seed` prints a generated admin password once, unless `SEED_ADMIN_PASSWORD` is set. Clear `SEED_ADMIN_PASSWORD`
afterwards. The admin must change the password at first login. Do **not** run `db:seed:sample` in production.

**Upgrades:**

1. `git pull`;
2. repeat the install, build and `prisma migrate deploy` steps;
3. `systemctl restart kafala-api kafala-web`.

Take a `pg_dump` (§7) before every migration.

## 5. systemd units

`/etc/systemd/system/kafala-api.service`:
```ini
[Unit]
Description=Kafala API (NestJS)
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=kafala
WorkingDirectory=/srv/kafala/app/backend
Environment=NODE_ENV=production
ExecStart=/usr/bin/node dist/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/srv/kafala/app/backend
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

`/etc/systemd/system/kafala-web.service`:
```ini
[Unit]
Description=Kafala web (Next.js)
After=network-online.target kafala-api.service

[Service]
User=kafala
WorkingDirectory=/srv/kafala/app
Environment=NODE_ENV=production
ExecStart=/srv/kafala/app/node_modules/.bin/next start -H 127.0.0.1 -p 3000
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/srv/kafala/app/.next
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now kafala-api kafala-web
curl -s http://127.0.0.1:4000/api/v1/health      # {"data":{"status":"ok","db":"up"}}
```

The API reads `backend/.env` through Nest's ConfigModule and listens on all interfaces at `PORT`. Keep 4000 closed in the
firewall, or bind it locally.

## 6. Nginx (HTTPS, `/api/v1` proxy)

`/etc/nginx/sites-available/kafala`:
```nginx
server {
    listen 80;
    server_name kafala.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name kafala.example.com;

    ssl_certificate     /etc/letsencrypt/live/kafala.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/kafala.example.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Backup import accepts up to 20 MB of JSON; photos are at most 150 KB.
    client_max_body_size 21m;

    location /api/v1/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # replaces any client-sent value; TRUST_PROXY=1 trusts this hop
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;                          # imports run in one transaction (up to 120 s)
    }

    # Swagger is off in production; block it at the edge as well.
    location /api/docs { return 404; }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/kafala /etc/nginx/sites-enabled/
sudo certbot --nginx -d kafala.example.com
sudo nginx -t && sudo systemctl reload nginx
```

## 7. Backups (nightly `pg_dump`, 14-day retention)

The in-app "Download backup" (v2 JSON) is a convenience export. **Disaster recovery relies on `pg_dump`.**

`/usr/local/sbin/kafala-backup.sh` (owner root, mode 700):
```bash
#!/bin/sh
set -eu
DIR=/var/backups/kafala            # root-only, outside any web root
mkdir -p "$DIR" && chmod 700 "$DIR"
FILE="$DIR/kafala-$(date +%Y%m%d-%H%M%S).dump"
docker exec kafala-postgres pg_dump -U postgres -d kafala -Fc > "$FILE.partial"
mv "$FILE.partial" "$FILE"
chmod 600 "$FILE"
find "$DIR" -name 'kafala-*.dump' -mtime +13 -delete
```

Root crontab (`sudo crontab -e`), every night at 02:30 server time:
```
30 2 * * * /usr/local/sbin/kafala-backup.sh >> /var/log/kafala-backup.log 2>&1
```

### Nightly token cleanup

Expired sessions and used reset links are never needed again, and a refresh-token row is written on every refresh. Delete
them nightly, as the app role `kafala_app` (it owns the tables; no superuser needed). A refresh token lives 7 days, so a
row revoked more than 7 days ago has also expired: reuse detection is unaffected.

`/usr/local/sbin/kafala-token-cleanup.sh` (owner root, mode 700):
```bash
#!/bin/sh
set -eu
docker exec kafala-postgres psql -U kafala_app -d kafala -v ON_ERROR_STOP=1 -c "
DELETE FROM refresh_tokens
 WHERE expires_at < now() - interval '7 days'
    OR revoked_at < now() - interval '7 days';
DELETE FROM password_reset_tokens
 WHERE used_at IS NOT NULL
    OR expires_at < now();"
```

Add it to the root crontab next to the backup, after it (02:45):
```
45 2 * * * /usr/local/sbin/kafala-token-cleanup.sh >> /var/log/kafala-backup.log 2>&1
```

- Copy `/var/backups/kafala` off the server, encrypted (e.g. `restic` or `rclone` with encryption). A backup on the same
  disk does not survive the loss of that disk.
- Check `kafala-backup.log` and the dump sizes weekly.

### Restore

Restore into a scratch database first, check it, and only then replace production.

```bash
F=/var/backups/kafala/kafala-YYYYMMDD-HHMMSS.dump
# 1. Check the dump into a scratch database
docker exec kafala-postgres createdb -U postgres -O kafala_app kafala_restore
docker exec -i kafala-postgres pg_restore -U postgres -d kafala_restore --no-owner --role=kafala_app < "$F"
docker exec kafala-postgres psql -U postgres -d kafala_restore -c "select count(*) from workers; select max(at) from audit_log;"

# 2. Replace production (the API must be stopped)
sudo systemctl stop kafala-web kafala-api
docker exec kafala-postgres pg_dump -U postgres -d kafala -Fc > /var/backups/kafala/pre-restore-$(date +%s).dump
docker exec -i kafala-postgres pg_restore -U postgres -d kafala --clean --if-exists --no-owner --role=kafala_app < "$F"
sudo systemctl start kafala-api kafala-web
curl -s http://127.0.0.1:4000/api/v1/health

# 3. Remove the scratch database
docker exec kafala-postgres dropdb -U postgres kafala_restore
```

Refresh tokens are restored with the data, so sessions from before the dump may still work. If the incident involved a
compromise, rotate `JWT_ACCESS_SECRET` and revoke the sessions:
`UPDATE users SET token_version = token_version + 1; UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL;`.
That signs everyone out.

## 8. PDPL checklist (Saudi Personal Data Protection Law)

The app stores personal data of workers (name, passport, Iqama, mobile, address, photo) and of staff users. Before you
store real records, check each item:

- [ ] **Lawful basis and purpose.** The purpose (employment and Kafala record-keeping) and the legal basis are
  documented. Collect only the fields the purpose needs.
- [ ] **Privacy notice.** Workers are told what is stored, why, for how long, and how to request access or correction.
- [ ] **Data inventory and records of processing** maintained, covering this server, the off-site backups and the SMTP
  provider.
- [ ] **Data location.** Server and backup storage locations are known. Cross-border transfer (e.g. off-site backups or
  SMTP outside the Kingdom) has been checked against the PDPL transfer rules.
- [ ] **Access control.** Each person has an individual account with the least role needed. Review users quarterly.
  Disable leavers the same day; disabling ends their sessions immediately.
- [ ] **Encryption.**
  - In transit: HTTPS only, HSTS, `REFRESH_COOKIE_SECURE=true`.
  - At rest: disk encryption on the server, and encrypted off-site backups.
- [ ] **Secrets.** Env files `chmod 600`. Secrets are never in git and are generated per environment. Rotate the
  secrets after staff changes.
- [ ] **Audit trail.** `audit_log` is kept, and an admin reviews `/audit` regularly. The retention period is decided and
  documented.
- [ ] **Retention and deletion.**
  - Archived workers keep their personal data. Define how long after the relationship ends records are kept.
  - Deleting a worker permanently needs a DBA procedure; the app archives only.
  - Backups expire after 14 days (off-site copies per your policy).
- [ ] **Data subject requests.** There is a process to export or correct a worker's data. The worker profile, the PDF
  export and `GET /workers/:id` cover access.
- [ ] **Breach response.** A plan exists: who to notify, how fast (the PDPL Implementing Regulations require notifying
  SDAIA within 72 hours of becoming aware), how to rotate secrets, and how to restore from backup.
- [ ] **Logs.** API logs contain user ids and paths (never query strings or bodies, so search terms such as names or
  Iqama numbers stay out). Reset links are never logged in production. Limit journald retention.
- [ ] **Test data.** No real personal data in `kafala_test` or `kafala_e2e`, or on developer machines.
- [ ] **Scope disclaimer.** The app keeps internal records only. It does not carry out or confirm a Kafala transfer, and
  it is not connected to Muqeem, Qiwa, Absher, GOSI or Mudad.
