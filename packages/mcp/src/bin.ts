#!/usr/bin/env node
/**
 * swipe-mcp: Swipe's MCP server, over stdio.
 *
 *   SWIPE_KEY=S... SWIPE_API_URL=http://localhost:8787 swipe-mcp
 *
 * SWIPE_KEY is an agent key's secret from the dashboard's Keys page. Add it to an MCP client
 * (Claude Desktop, Claude Code, Cursor, ...) as a stdio server; the agent gets swipe_key and
 * swipe_pay.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createSwipeMcp } from './index.js'

const secret = process.env.SWIPE_KEY
if (!secret) {
  console.error('swipe-mcp: set SWIPE_KEY to an agent key secret from the Keys page.')
  process.exit(2)
}
const server = createSwipeMcp({
  secret,
  api: process.env.SWIPE_API_URL ?? 'http://localhost:8787',
})
await server.connect(new StdioServerTransport())
