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
restore() { "$litestream" restore -config "$config" -if-replica-exists "$@" "$DATABASE_PATH"; }

# The first folder can hold more files than a day's free downloads (2,500), and running out halfway
# leaves nothing. So look at the plan first, which only lists: when it is too long, take the last
# full copy and the oldest changes after it that fit. Only for this one move, never the new folder:
# going on from an earlier point there would put two histories in one place.
fits="${BACKUP_FITS:-1000}"
restore_first() {
  local plan upto
  export BACKUP_PATH="$first"
  if ! plan="$("$litestream" restore -config "$config" -dry-run -json "$DATABASE_PATH" 2>&1)"; then
    # Nothing there is an answer. Anything else means the bucket can't be read, so stop.
    if grep -q 'no matching backup files available' <<< "$plan"; then
      export BACKUP_PATH=swipe-api-2
      return
    fi
    echo "$plan" >&2
    exit 1
  fi
  upto="$(node -e '
    const said = require("fs").readFileSync(0, "utf8")
    const { files } = JSON.parse(said.slice(said.indexOf("{")))
    const most = Number(process.argv[1])
    if (files.length <= most) process.exit()
    const last = files[most - 1]
    console.error(`host: ${files.length} files to fetch, more than ${most}: going back to ${last.timestamp}`)
    console.log(last.max_txid)
  ' "$fits" <<< "$plan")"
  restore ${upto:+-txid "$upto"}
  export BACKUP_PATH=swipe-api-2
}

if [ ! -f "$DATABASE_PATH" ]; then
  echo "host: bringing the database back from $BACKUP_BUCKET"
  restore
  if [ ! -f "$DATABASE_PATH" ]; then restore_first; fi
  if [ -f "$DATABASE_PATH" ]; then echo "host: restored"; else echo "host: no copy yet, starting fresh"; fi
fi
exec "$litestream" replicate -config "$config" -exec "$api"
