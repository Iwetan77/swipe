# AGENTS.md

How to find your way around Swipe and run it.

## How to run

```bash
pnpm install
pnpm demo        # API + web + a seeded demo business on testnet (see DEMO.md)
```

`pnpm demo:check` uses a running demo end to end, one payment included. Offline checks: `pnpm check` (typecheck, lint, unit tests) and, in `contracts/`, `cargo test --workspace`.

## Repo map

| Path                 | What                                                                             |
| -------------------- | -------------------------------------------------------------------------------- |
| `contracts/`         | Soroban contracts (Rust workspace): invoice registry, spend policy, payout batch |
| `packages/sdk`       | `@swipe/sdk`: payment intents, checkout, invoices, payouts, keys, webhook verify |
| `packages/cli`       | `swipe` CLI: run a business (built on the SDK), or spend with a key              |
| `packages/mcp`       | `swipe-mcp`: MCP server for agent keys (`swipe_key`, `swipe_pay`)                |
| `packages/mpp-stock` | the stock `@stellar/mpp` client, for the MPP gate's interop check                |
| `packages/ui`        | Design system: icons, odometer                                                   |
| `packages/util`      | Small helpers: UUIDv7                                                            |
| `apps/api`           | Hono API, chain watcher, webhook worker; SQLite via Drizzle                      |
| `apps/web`           | Next.js: landing, hosted checkout, Charge screen, dashboard                      |
| `examples/shop`      | A shop on its own address that takes payments with `swipe.js` and a webhook      |
| `scripts/`           | deploy, verify:onchain, e2e, demo, `host/` (hosting)                             |
| `docs/`              | `APPS.md`, `CONTRACTS.md`, `KEYS.md`, `HOSTING.md`, provider docs                |
| `DEPLOYMENTS.json`   | Contract ids and key transaction hashes, machine-readable                        |
| `DECISIONS.md`       | Choices that could have gone either way                                          |

## Rules

- Money is integer base units (`bigint`), never floats.
- A payment is paid only when read from the chain. The server checks asset and issuer, amount,
  destination and reference.
- Testnet only. Secrets in `.env` (gitignored); `.env.example` lists them.
- Commit messages carry no attribution lines; `.githooks/commit-msg` enforces it
  (`git config core.hooksPath .githooks`).
