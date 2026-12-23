#!/usr/bin/env bash
# Runs the API's container the way a host does: PORT from the host, a volume for the database, and
# a restart in between. The business registered before the restart must be there after it.
set -euo pipefail
image="${1:?usage: container-check.sh <image>}"
name="swipe-check-$$"
volume="$name-data"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true' EXIT

start() {
  docker run -d --name "$name" -p 127.0.0.1:18950:3456 -v "$volume:/data" \
    -e PORT=3456 -e DATA_DIR=/data -e STELLAR_NETWORK=testnet \
    -e WEB_URL=https://swipe.example -e PROXY_SECRET=check -e CLIENT_IP_HEADER=x-real-ip \
    "$image" >/dev/null
  for _ in $(seq 1 60); do
    if curl -fs http://127.0.0.1:18950/health 2>/dev/null | grep -q '"watching":true'; then return; fi
    sleep 1
  done
  docker logs "$name" >&2
  echo "container-check: FAIL: it did not come up" >&2
  exit 1
}

start
echo "container-check: up, and following the chain"
key="$(curl -fs http://127.0.0.1:18950/v1/businesses -H 'content-type: application/json' \
  -d '{"name":"Ada","account":"CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ"}' |
  sed -E 's/.*"api_key":"([^"]+)".*/\1/')"
docker rm -f "$name" >/dev/null
start
curl -fs -H "authorization: Bearer $key" http://127.0.0.1:18950/v1/business | grep -q '"name":"Ada"'
echo "container-check: a new container on the same volume still has the business"
echo "container-check: memory $(docker stats --no-stream --format '{{.MemUsage}}' "$name")"
echo "container-check: passed"
