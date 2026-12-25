#!/usr/bin/env node
/**
 * The one program an agent needs, as Swipe's website hands it out (`/swipe.tgz`):
 *
 *   npx -y https://justswipe.vercel.app/swipe.tgz mcp        an MCP server, for an AI client
 *   npx -y https://justswipe.vercel.app/swipe.tgz pay <url>  the command line
 *
 * It is this repository's own CLI and MCP server in one file, built by apps/web/scripts/agent.mjs.
 * It reads SWIPE_KEY and SWIPE_API_URL (the same site) from the environment.
 */
if (process.argv[2] === 'mcp') await import('./bin.js')
else await import('../../cli/src/bin.js')
