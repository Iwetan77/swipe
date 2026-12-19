# Swipe

**Just swipe it.**

Swipe is a business account on Stellar. A business gets paid in dollars, decides who and what can
spend them, and moves money out, from a phone, with no card machine. Every network fee is
sponsored, so nobody needs XLM to pay or get paid.

> Work in progress for Stellar Hacks: Full Orbit. The status table below says exactly what runs
> today. Anything not marked **live** is not claimed.

## Who it is for

Small and mid-size businesses, especially in Africa, that get paid from abroad, hold dollars, and
pay staff and suppliers.

## Status

| Feature                                                          | Status    |
| ---------------------------------------------------------------- | --------- |
| Invoice registry contract (pay once, emits receipt event)        | not built |
| Passkey business account, zero-XLM sponsored payment             | not built |
| Payment intents, hosted checkout, chain watcher, signed webhooks | not built |
| Payments from outside wallets (muxed address) settle             | not built |
| Phone till, dashboard live tape                                  | not built |
| Staff / agent / card keys with on-chain spend policy             | not built |
| Agent payments over x402                                         | not built |
| Invoices anyone can pay, batch payouts                           | not built |
| Naira cash-out (Daya)                                            | not built |
| Money in from other chains (CCTP)                                | not built |

## How to run

```bash
pnpm install
pnpm check
```

`pnpm demo` (one command for the whole demo) arrives with Phase 7.

## Security

Testnet only. The smart-account client kit (`smart-account-kit`) and the OpenZeppelin
stellar-accounts v0.8.0 artifacts it deploys are **not independently audited**. Keep value small.

## License

Apache-2.0
