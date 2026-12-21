#!/usr/bin/env bash
# What a judge does first: clone the pushed repo into an empty folder, install from the lockfile,
# and run every offline check. Catches anything that only works because of files on this machine.
set -euo pipefail

repo="${1:-https://github.com/Iwetan77/swipe.git}"
dir="$(mktemp -d)"
trap 'rm -rf -- "$dir"' EXIT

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

echo "fresh-clone: passed at $(git rev-parse --short HEAD)"
