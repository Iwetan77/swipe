#!/usr/bin/env bash
# The API as one JavaScript file in dist/, for a small server: it starts in a second and needs a
# third of the memory of running the TypeScript directly.
set -euo pipefail
cd "$(dirname "$0")"
# Some dependencies are CommonJS and call require().
banner="import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"
esbuild src/index.ts --bundle --platform=node --target=node22 --format=esm \
  --outfile=dist/index.mjs --banner:js="$banner" --log-level=warning --log-override:large-file=silent
cp src/db/migrate.sql dist/
