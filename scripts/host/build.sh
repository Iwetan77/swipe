#!/usr/bin/env bash
# Builds the Swipe API on a host that runs plain Node (render.yaml): the API's packages from the
# lockfile, and Litestream, which copies the database off the machine as it changes.
set -euo pipefail
cd "$(dirname "$0")/../.."

LITESTREAM=0.5.21
LITESTREAM_SHA256=c6bf22d41d4d33a1b7bdcab72babba74f412d20b3404ac4079dd32902c914cb6

# The pnpm version this repo pins, whatever the host has.
pnpm_version="$(node -p "require('./package.json').packageManager.split('@')[1].split('+')[0]")"
npx --yes "pnpm@$pnpm_version" install --frozen-lockfile --filter '@swipe/api...'
npx --yes "pnpm@$pnpm_version" --filter @swipe/api build

mkdir -p .host
if [ "$(cat .host/litestream.version 2>/dev/null || true)" != "$LITESTREAM" ]; then
  tmp="$(mktemp -d)"
  trap 'rm -rf -- "$tmp"' EXIT
  curl -fsSL --retry 3 -o "$tmp/litestream.tar.gz" \
    "https://github.com/benbjohnson/litestream/releases/download/v$LITESTREAM/litestream-$LITESTREAM-linux-x86_64.tar.gz"
  echo "$LITESTREAM_SHA256  $tmp/litestream.tar.gz" | sha256sum --check --quiet
  tar -xzf "$tmp/litestream.tar.gz" -C "$tmp" litestream
  install -m 755 "$tmp/litestream" .host/litestream
  echo "$LITESTREAM" > .host/litestream.version
fi
echo "host: built"
