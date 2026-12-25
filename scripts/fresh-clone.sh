#!/usr/bin/env bash
# What a judge does first: clone the pushed repo into an empty folder, install from the lockfile,
# run every offline check, then run `pnpm demo` with no keys and no setup, and take a payment
# with it. Catches anything that only works because of files on this machine.
set -euo pipefail

repo="${1:-https://github.com/Iwetan77/swipe.git}"
# Its own ports, so a demo already running here is left alone.
export DEMO_API_PORT="${DEMO_API_PORT:-18787}"
export DEMO_WEB_PORT="${DEMO_WEB_PORT:-13000}"
export DEMO_SHOP_PORT="${DEMO_SHOP_PORT:-18790}"
export DEMO_STORE_PORT="${DEMO_STORE_PORT:-14100}"
# Nothing from this shell may stand in for what a new machine doesn't have.
unset SWIPE_SPONSOR_SECRET SWIPE_DEPLOYER_SECRET OZ_RELAYER_API_KEY SWIPE_API_KEY SWIPE_KEY

dir="$(mktemp -d)"
demo=""
cleanup() {
  if [ -n "$demo" ]; then
    kill -TERM -- "-$demo" 2>/dev/null || true
    wait "$demo" 2>/dev/null || true
  fi
  rm -rf -- "$dir"
}
trap cleanup EXIT

echo "fresh-clone: cloning $repo into $dir"
git clone --quiet --depth 1 "$repo" "$dir/swipe"
cd "$dir/swipe"

echo "fresh-clone: nothing secret came with it"
if [ -e .env ]; then echo "fresh-clone: .env is in the repo" >&2; exit 1; fi
test -f .env.example

echo "fresh-clone: installing from the lockfile"
pnpm install --frozen-lockfile --silent

echo "fresh-clone: pnpm check"
pnpm check

echo "fresh-clone: pnpm demo, with no keys and no setup"
setsid pnpm demo > demo.log 2>&1 &
demo=$!
for _ in $(seq 1 600); do
  if grep -q 'Swipe is running' demo.log; then break; fi
  if ! kill -0 "$demo" 2>/dev/null; then break; fi
  sleep 1
done
if ! grep -q 'Swipe is running' demo.log; then
  echo "fresh-clone: pnpm demo did not come up" >&2
  cat demo.log >&2
  exit 1
fi
grep '^demo:' demo.log

echo "fresh-clone: using it"
if ! pnpm --silent demo:check; then
  tail -40 demo.log >&2
  exit 1
fi

echo "fresh-clone: passed at $(git rev-parse --short HEAD)"
