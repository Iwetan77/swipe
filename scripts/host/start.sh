#!/usr/bin/env bash
# Starts the Swipe API on a host. Where the disk lasts, name a folder on it in DATA_DIR and
# the database simply lives there. Where it is wiped at every restart, it needs a backup bucket:
#
# With one set: bring the database back first, then run the API under Litestream,
# which copies every change to the bucket within seconds. If the bucket can't be read, stop: an
# empty database would look like every business had vanished, and would then be copied over it.
set -euo pipefail
cd "$(dirname "$0")/../.."

export DATABASE_PATH="${DATABASE_PATH:-${DATA_DIR:-$PWD/data}/swipe.db}"
mkdir -p "$(dirname "$DATABASE_PATH")"
# One process, no wrapper in between, so a stop signal reaches the API itself.
api="node --max-old-space-size=320 apps/api/dist/index.mjs"

if [ -z "${BACKUP_BUCKET:-}" ]; then
  if [ -n "${DATA_DIR:-}" ]; then
    echo "host: the database is on this server's own disk, at $DATABASE_PATH"
  else
    echo "host: no DATA_DIR and no BACKUP_BUCKET. Everything is forgotten at a restart." >&2
  fi
  exec $api
fi

for v in BACKUP_ENDPOINT BACKUP_KEY_ID BACKUP_KEY; do
  if [ -z "${!v:-}" ]; then echo "host: BACKUP_BUCKET is set but $v is not" >&2; exit 1; fi
done
litestream="$PWD/.host/litestream"
config="$PWD/scripts/host/litestream.yml"

# The folder in the bucket. The first one filled up with thousands of tiny files, and merging them
# used up the free plan's downloads every day. It is still read when the new one is empty.
export BACKUP_PATH=swipe-api-2
first=swipe-api
restore() { "$litestream" restore -config "$config" -if-replica-exists "$DATABASE_PATH"; }

if [ ! -f "$DATABASE_PATH" ]; then
  echo "host: bringing the database back from $BACKUP_BUCKET"
  restore
  if [ ! -f "$DATABASE_PATH" ]; then BACKUP_PATH="$first" restore; fi
  if [ -f "$DATABASE_PATH" ]; then echo "host: restored"; else echo "host: no copy yet, starting fresh"; fi
fi
exec "$litestream" replicate -config "$config" -exec "$api"
