# AGENTS.md

How to find your way around Swipe and run it.

## How to run

```bash
pnpm install
pnpm demo        # API + web + a seeded demo business on testnet (see DEMO.md)
```

Offline checks: `pnpm check` (typecheck, lint, unit tests) and, in `contracts/`, `cargo test --workspace`.

## Repo map

| Path                 | What                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------- |
| `contracts/`         | Soroban contracts (Rust workspace): invoice registry, spend policy, payout batch      |
| `packages/sdk`       | `@swipe/sdk`: money helpers, payment intents, checkout, webhook verify, keys, payouts |
| `packages/cli`       | `swipe` CLI, same API as the SDK                                                      |
| `packages/mcp`       | `swipe-mcp`: MCP server for agent keys (`swipe_key`, `swipe_pay`)                     |
| `packages/mpp-stock` | the stock `@stellar/mpp` client, for the MPP gate's interop check                     |
| `packages/ui`        | Design system: icons, odometer                                                        |
| `packages/util`      | Small helpers: UUIDv7                                                                 |
| `apps/api`           | Hono API, chain watcher, webhook worker; SQLite via Drizzle                           |
| `apps/web`           | Next.js: landing, hosted checkout, Charge screen, dashboard                           |
| `scripts/`           | deploy, verify:onchain, e2e, demo                                                     |
| `docs/`              | `CONTRACTS.md`, provider docs                                                         |
| `DEPLOYMENTS.json`   | Contract ids and key transaction hashes, machine-readable                             |
| `DECISIONS.md`       | Choices that could have gone either way                                               |

## Rules

- Money is integer base units (`bigint`), never floats.
- A payment is paid only when read from the chain. The server checks asset and issuer, amount,
  destination and reference.
- Testnet only. Secrets in `.env` (gitignored); `.env.example` lists them.
- Commit messages carry no attribution lines; `.githooks/commit-msg` enforces it
  (`git config core.hooksPath .githooks`).
