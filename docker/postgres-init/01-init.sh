#!/bin/sh
# Runs ONLY on first initialisation of the kafala_pgdata volume.
# To change passwords later use: ALTER ROLE kafala_app PASSWORD '...';
set -e

psql -v ON_ERROR_STOP=1 -v app_pw="$KAFALA_APP_PASSWORD" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
SELECT format('CREATE ROLE kafala_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kafala_app')
\gexec
SELECT format('ALTER ROLE kafala_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_pw')
\gexec
SQL

for db in kafala kafala_test kafala_e2e kafala_shadow; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
SELECT 'CREATE DATABASE $db OWNER kafala_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$db')
\gexec
SQL
done
