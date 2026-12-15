#!/bin/sh
# Nightly Kafala DB dump (installed as /opt/backups/kafala-db.sh). Keeps 14 days.
# Prunes old dumps only after the new one is confirmed non-empty.
set -eu
umask 077
DIR=/opt/backups/kafala
mkdir -p -m 700 "$DIR"
chmod 700 "$DIR"
OUT="$DIR/kafala-$(date +%Y%m%d-%H%M%S).sql.gz"
docker exec kafala_postgres pg_dump -U postgres -d kafala --no-owner | gzip > "$OUT"
if [ "$(gzip -dc "$OUT" | head -c 100 | wc -c)" -lt 100 ]; then
  echo "$(date) backup FAILED: $OUT is empty" >&2
  exit 1
fi
find "$DIR" -name 'kafala-*.sql.gz' -mtime +14 -delete
echo "$(date) $OUT $(du -h "$OUT" | cut -f1)"
