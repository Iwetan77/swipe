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

| Feature                                                                               | Status                                                                                       |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Invoice registry contract (pay once, emits receipt event)                             | **live** on testnet                                                                          |
| Passkey account pays an invoice holding zero XLM, fee sponsored                       | **live** on testnet, by script (`pnpm e2e:sponsored-pay`); in the browser from Phase 4       |
| Payment intents (Idempotency-Key, server-side prices), chain watcher, signed webhooks | **live** on testnet via the API and SDK (`pnpm e2e:accept`); hosted checkout page in Phase 4 |
| Payments from any wallet to the invoice's muxed address settle                        | **live** on testnet (`pnpm e2e:accept`)                                                      |
| Phone till, dashboard live tape                                                       | not built                                                                                    |
| Staff / agent / card keys with on-chain spend policy                                  | not built                                                                                    |
| Agent payments over x402                                                              | not built                                                                                    |
| Invoices anyone can pay, batch payouts                                                | not built                                                                                    |
| Naira cash-out (Daya)                                                                 | not built                                                                                    |
| Money in from other chains (CCTP)                                                     | not built                                                                                    |

## How to run

```bash
pnpm install
pnpm check
```

`pnpm demo` (one command for the whole demo) arrives with Phase 7.

## How the zero-XLM payment works

A passkey account is a smart contract (OpenZeppelin stellar-accounts v0.8.0). It never signs a
transaction envelope; it signs only the authorization for the exact call (`pay` this invoice,
and the USDC transfer inside it). OpenZeppelin Channels, or Swipe's own sponsor account if
Channels is unavailable, wraps that in a transaction and pays the fee. `pnpm e2e:sponsored-pay`
proves it on testnet: it checks the account holds 0 XLM before and after paying. In scripts
the passkey is a software P-256 key (`packages/chain/src/virtual-passkey.ts`) checked by the same
on-chain WebAuthn verifier; in the browser it is the device's own passkey.

## Security

Testnet only. The smart-account client kit (`smart-account-kit`) and the OpenZeppelin
stellar-accounts v0.8.0 artifacts it deploys are **not independently audited**. Keep value small.

## License

Apache-2.0
