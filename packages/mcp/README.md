# Swipe for AI agents (MCP)

An MCP server that lets an AI client pay for things from a shop's account, inside limits a contract
enforces. The owner makes an agent key in the dashboard (**Keys**), and its secret goes here:

```json
{
  "mcpServers": {
    "swipe": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/swipe", "swipe-mcp"],
      "env": { "SWIPE_KEY": "S...", "SWIPE_API_URL": "https://justswipe.vercel.app" }
    }
  }
}
```

`/path/to/swipe` is a clone of this repo, after `pnpm install`. The client gets two tools:

- `swipe_key`: what the key may spend, and what it has left
- `swipe_pay`: pays a URL that asks for payment (x402 or MPP) and returns its answer. Above the
  amount the owner set, it waits for them to approve.

The code is [src/index.ts](src/index.ts). What a key can and can't do is in
[docs/KEYS.md](../../docs/KEYS.md).
