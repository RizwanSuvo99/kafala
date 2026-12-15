#!/bin/sh
# Production DB init. Runs ONLY on first initialisation of the data volume.
# Creates the non-superuser runtime role kafala_app and the kafala database it owns.
set -e

psql -v ON_ERROR_STOP=1 -v app_pw="$KAFALA_APP_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SELECT format('CREATE ROLE kafala_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kafala_app')
\gexec
SELECT 'CREATE DATABASE kafala OWNER kafala_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'kafala')
\gexec
SQL
