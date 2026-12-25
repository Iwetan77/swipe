# Swipe for AI agents (MCP)

An MCP server that lets an AI client pay for things from a shop's account, inside limits a contract
enforces. The owner makes an agent key in the dashboard (**Keys**), and its secret goes here:

```json
{
  "mcpServers": {
    "swipe": {
      "command": "npx",
      "args": ["-y", "https://justswipe.vercel.app/swipe.tgz", "mcp"],
      "env": { "SWIPE_KEY": "S...", "SWIPE_API_URL": "https://justswipe.vercel.app" }
    }
  }
}
```

It needs Node 22.13 or later. From a clone of this repo, after `pnpm install`, the command is `pnpm`
with `["--dir", "/path/to/swipe", "swipe-mcp"]`. The client gets two tools:

- `swipe_key`: what the key may spend, and what it has left
- `swipe_pay`: pays a Swipe checkout, invoice or payment link and returns the receipt, or pays a URL
  that asks for payment (x402 or MPP) and returns its answer. Above the
  amount the owner set, it waits for them to approve.

The code is [src/index.ts](src/index.ts). What a key can and can't do is in
[docs/KEYS.md](../../docs/KEYS.md).
