#!/usr/bin/env bash
# `pnpm host:rehearse`: what a free host does to a server, done here first. Runs the API with the
# host's own start script against a throwaway S3 server, then:
#
#   - cuts the power (SIGKILL), wipes the disk, starts again: the business is still there;
#   - leaves it alone: it must not keep adding files to the bucket;
#   - puts the copy where the first version kept it, starts again: it is brought over, also when
#     there are more files than it may fetch;
#   - changes something and stops it politely (SIGTERM) at once, wipes the disk, starts again:
#     the last change is there too;
#   - starts with an empty disk and a bucket it can't reach: it must refuse to run.
#
# Everything lives in a temporary folder. The keys below open nothing but that throwaway server.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "$(uname -sm)" = "Linux x86_64" ] || { echo "rehearse: needs Linux on x86_64, like the host" >&2; exit 1; }

VERSITYGW=1.12.0
VERSITYGW_SHA256=15b44981a0e50e3c96eaa44c416b396a12122fe3f625e71f2db1c26cf36d508e
API_PORT_=18900
S3_PORT=18901

dir="$(mktemp -d)"
s3=""
api=""
stop_group() { [ -z "$1" ] || kill "-$2" -- "-$1" 2>/dev/null || true; }
cleanup() {
  stop_group "$api" KILL
  stop_group "$s3" KILL
  wait 2>/dev/null || true
  rm -rf -- "$dir"
}
trap cleanup EXIT
say() { echo "rehearse: $*"; }
fail() { say "FAIL: $*" >&2; tail -40 "$dir/api.log" >&2; exit 1; }

bash scripts/host/build.sh
if [ ! -x .host/versitygw ]; then
  name="versitygw_v${VERSITYGW}_Linux_x86_64"
  curl -fsSL --retry 3 -o "$dir/s3.tgz" \
    "https://github.com/versity/versitygw/releases/download/v$VERSITYGW/$name.tar.gz"
  echo "$VERSITYGW_SHA256  $dir/s3.tgz" | sha256sum --check --quiet
  tar -xzf "$dir/s3.tgz" -C "$dir"
  install -m 755 "$dir/$name/versitygw" .host/versitygw
fi

mkdir -p "$dir/s3/swipe" "$dir/disk"
setsid .host/versitygw --port "127.0.0.1:$S3_PORT" --access rehearse --secret rehearse-only \
  posix "$dir/s3" > "$dir/s3.log" 2>&1 &
s3=$!

# A new sponsor key: the server funds it from Friendbot by itself.
sponsor="$(cd apps/api && node -p "require('@stellar/stellar-sdk').Keypair.random().secret()")"
url="http://127.0.0.1:$API_PORT_"
fits=1000
start() {
  # Set but empty, so a developer's .env can't fill them in.
  setsid env BACKUP_FITS="$fits" API_PORT= OZ_RELAYER_API_KEY= KEEP_AWAKE_URL= PORT="$API_PORT_" WEB_URL=https://swipe.example \
    STELLAR_NETWORK=testnet SWIPE_SPONSOR_SECRET="$sponsor" PROXY_SECRET=rehearse \
    CLIENT_IP_HEADER=cf-connecting-ip DATABASE_PATH="$dir/disk/swipe.db" \
    BACKUP_ENDPOINT="${1:-http://127.0.0.1:$S3_PORT}" BACKUP_BUCKET=swipe \
    BACKUP_KEY_ID=rehearse BACKUP_KEY=rehearse-only \
    bash scripts/host/start.sh >> "$dir/api.log" 2>&1 &
  api=$!
}
up() {
  for _ in $(seq 1 60); do
    if curl -fs "$url/health" 2>/dev/null | grep -q '"watching":true'; then return; fi
    kill -0 "$api" 2>/dev/null || fail "the server stopped by itself"
    sleep 1
  done
  fail "the server did not come up"
}
wipe() { wait "$api" 2>/dev/null || true; rm -rf -- "$dir/disk"; mkdir "$dir/disk"; }
business() { curl -fs -H "authorization: Bearer $key" "$@" "$url/v1/business"; }

start
up
say "the server is up and following the chain"
grep -q 'no copy yet, starting fresh' "$dir/api.log" || fail "it did not look for a copy first"
key="$(curl -fs "$url/v1/businesses" -H 'content-type: application/json' \
  -d '{"name":"Ada","account":"CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ"}' |
  node -p 'JSON.parse(require("fs").readFileSync(0)).api_key')"
sleep 10
stop_group "$api" KILL
wipe
start
up
business | grep -q '"name":"Ada"' || fail "the business did not survive a power cut"
say "power cut and wiped disk: the business is still there"

# Every file in the bucket is fetched again to be merged, and a free plan counts those.
files() { find "$dir/s3/swipe/swipe-api-2" -name '*.ltx' | wc -l; }
sleep 10
before="$(files)"
sleep 20
added="$(($(files) - before))"
[ "$added" -le 2 ] || fail "with nothing going on, it added $added files to the bucket in 20 seconds"
say "with nothing going on, it leaves the bucket alone"

stop_group "$api" KILL
wipe
mv "$dir/s3/swipe/swipe-api-2" "$dir/s3/swipe/swipe-api"
start
up
business | grep -q '"name":"Ada"' || fail "the business was not brought over from the first folder"
say "a copy in the first folder is brought over to the new one"

# Every change is a file. Allow fewer than there are, and it must still start, a little behind.
for n in 1 2 3 4 5 6; do
  business -X PATCH -H 'content-type: application/json' -d "{\"name\":\"Ada $n\"}" > /dev/null
  sleep 6
done
stop_group "$api" KILL
wipe
rm -rf -- "$dir/s3/swipe/swipe-api"
mv "$dir/s3/swipe/swipe-api-2" "$dir/s3/swipe/swipe-api"
fits=3
: > "$dir/s3.log"
start
up
grep -q 'more than 3: going back to' "$dir/api.log" || fail "it did not notice there was too much to fetch"
fetched="$(grep -acE 'GET .*/swipe-api/.*\.ltx' "$dir/s3.log" || true)"
[ "$fetched" -ge 1 ] && [ "$fetched" -le 3 ] || fail "it fetched $fetched files, and 3 were allowed"
now="$(business | node -p 'JSON.parse(require("fs").readFileSync(0)).name')"
[[ "$now" == Ada* && "$now" != "Ada 6" ]] || fail "it is not a little behind: $now"
say "with too much to fetch, it starts from the last full copy (at \"$now\") with $fetched downloads"
fits=1000

business -X PATCH -H 'content-type: application/json' -d '{"name":"Ada Bakery"}' > /dev/null
kill -TERM "$api"
wipe
start
up
business | grep -q '"name":"Ada Bakery"' || fail "the last change was lost in a normal restart"
say "restarted right after a change: the change is still there"
say "memory in use: $(ps -o rss= -g "$api" | awk '{s+=$1} END {print int(s/1024)}') MB"

kill -TERM "$api"
wipe
start "http://127.0.0.1:1"
for _ in $(seq 1 90); do kill -0 "$api" 2>/dev/null || break; sleep 1; done
if kill -0 "$api" 2>/dev/null; then fail "it ran without its data"; fi
if wait "$api"; then fail "it exited as if all were well"; fi
[ ! -f "$dir/disk/swipe.db" ] || fail "it made an empty database"
api=""
say "bucket out of reach: it refuses to start with an empty database"
say "passed"
