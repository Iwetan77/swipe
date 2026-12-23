#!/usr/bin/env bash
# Starts the Swipe API on a host whose disk is wiped at every restart (render.yaml).
#
# With a backup bucket set: bring the database back first, then run the API under Litestream,
# which copies every change to the bucket within seconds. If the bucket can't be read, stop: an
# empty database would look like every business had vanished, and would then be copied over it.
set -euo pipefail
cd "$(dirname "$0")/../.."

export DATABASE_PATH="${DATABASE_PATH:-$PWD/data/swipe.db}"
mkdir -p "$(dirname "$DATABASE_PATH")"
# One process, no wrapper in between, so a stop signal reaches the API itself.
api="node --max-old-space-size=320 apps/api/dist/index.mjs"

if [ -z "${BACKUP_BUCKET:-}" ]; then
  echo "host: BACKUP_BUCKET is not set. Everything is forgotten when this server restarts." >&2
  exec $api
fi

for v in BACKUP_ENDPOINT BACKUP_KEY_ID BACKUP_KEY; do
  if [ -z "${!v:-}" ]; then echo "host: BACKUP_BUCKET is set but $v is not" >&2; exit 1; fi
done
litestream="$PWD/.host/litestream"
config="$PWD/scripts/host/litestream.yml"

if [ ! -f "$DATABASE_PATH" ]; then
  echo "host: bringing the database back from $BACKUP_BUCKET"
  "$litestream" restore -config "$config" -if-replica-exists "$DATABASE_PATH"
  if [ -f "$DATABASE_PATH" ]; then echo "host: restored"; else echo "host: no copy yet, starting fresh"; fi
fi
exec "$litestream" replicate -config "$config" -exec "$api"
