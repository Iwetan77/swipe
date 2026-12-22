# Swipe

**Just swipe it.**

Swipe is a business account on Stellar. A business gets paid in dollars, decides who and what can
spend them, and moves money out, from a phone, with no card machine. Every network fee is
sponsored, so nobody needs XLM to pay or get paid.

![Swipe's landing page, with a ticket you can swipe](docs/screenshots/home-1440.png)

|                       Charge                       |                    Checkout                    |                    Dashboard                     |
| :------------------------------------------------: | :--------------------------------------------: | :----------------------------------------------: |
| ![Charge](docs/screenshots/charge-waiting-390.png) | ![Checkout](docs/screenshots/checkout-390.png) | ![Dashboard](docs/screenshots/dashboard-390.png) |

> Built for Stellar Hacks: Full Orbit. The status table below says exactly what runs today.
> Anything not marked **live** is not claimed.

## Who it is for

Small and mid-size businesses, especially in Africa, that get paid from abroad, hold dollars, and
pay staff and suppliers.

## Status

| Feature                                                                                                                                                                                                                                                                                                                                                                    | Status                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Invoice registry contract (pay once, emits receipt event)                                                                                                                                                                                                                                                                                                                  | **live** on testnet                                                                                                                                                                                                                                                            |
| Passkey account pays an invoice holding zero XLM, fee sponsored                                                                                                                                                                                                                                                                                                            | **live** on testnet, in the browser (`pnpm e2e:web`) and by script (`pnpm e2e:sponsored-pay`)                                                                                                                                                                                  |
| Payment intents (Idempotency-Key, server-side prices), chain watcher, signed webhooks                                                                                                                                                                                                                                                                                      | **live** on testnet via the API and SDK (`pnpm e2e:accept`)                                                                                                                                                                                                                    |
| Payments from any wallet to the invoice's muxed address settle                                                                                                                                                                                                                                                                                                             | **live** on testnet (`pnpm e2e:accept`)                                                                                                                                                                                                                                        |
| Hosted checkout: swipe to pay with a passkey, or pay from any Stellar wallet                                                                                                                                                                                                                                                                                               | **live** on testnet (`pnpm e2e:web` covers the passkey path)                                                                                                                                                                                                                   |
| Charge screen (keypad, QR, flips to Paid from the chain; cancel closes the invoice on-chain)                                                                                                                                                                                                                                                                               | **live** on testnet (`pnpm e2e:web`)                                                                                                                                                                                                                                           |
| Dashboard: today's takings, day chart, live tape, payments list with CSV, payment detail                                                                                                                                                                                                                                                                                   | **live** on testnet (`pnpm e2e:web`)                                                                                                                                                                                                                                           |
| Test dollars for a new payer's account                                                                                                                                                                                                                                                                                                                                     | **testnet only**: 5 test USDC once per account, from Swipe's sponsor                                                                                                                                                                                                           |
| Staff / agent / card keys: limit per day, week or month, per-payment cap, payee allowlist, end date, enforced on-chain by Swipe's spend policy                                                                                                                                                                                                                             | **live** on testnet (`pnpm e2e:control`: every refusal is a real failed transaction, hashes in `DEPLOYMENTS.json`)                                                                                                                                                             |
| Owner approval above a key's threshold (one exact payment, written on-chain); freeze one key or every key                                                                                                                                                                                                                                                                  | **live** on testnet (`pnpm e2e:control`)                                                                                                                                                                                                                                       |
| Keys screens: asks waiting with swipe to approve, new key with passkey, key page with swipe to freeze                                                                                                                                                                                                                                                                      | **live** on testnet (`pnpm e2e:web`)                                                                                                                                                                                                                                           |
| Agents pay x402 routes from the business account with a key (`pnpm swipe pay <url>`), asking the owner above the threshold                                                                                                                                                                                                                                                 | **live** on testnet (`pnpm e2e:agents`)                                                                                                                                                                                                                                        |
| Merchants charge agents with `swipe.protect(route, price)`; Swipe's own facilitator settles, fee sponsored                                                                                                                                                                                                                                                                 | **live** on testnet (`pnpm e2e:agents`)                                                                                                                                                                                                                                        |
| Run a business from the terminal: `pnpm swipe charge`, `invoice`, `payout`, `keys`, `today`, and `@swipe/sdk` for the same in code                                                                                                                                                                                                                                         | **live** on testnet (`pnpm fresh-clone` takes a payment with `swipe charge --wait`)                                                                                                                                                                                            |
| Settings: business details; switch the browser between testnet and mainnet                                                                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:web`); mainnet shows as not set up, since no mainnet contracts are deployed                                                                                                                                                                                |
| MCP server for agent keys (`pnpm swipe-mcp`): an AI client gets `swipe_key` (limits and spend, read from the chain) and `swipe_pay` (pays x402 routes, asking the owner above the threshold)                                                                                                                                                                               | **live** on testnet (`pnpm e2e:agents` drives it through a real MCP client over stdio)                                                                                                                                                                                         |
| Merchants charge over MPP too: the same `swipe.protect` route answers with an MPP `stellar` charge challenge, and Swipe settles it, fee sponsored. A plain Stellar wallet with the stock `@stellar/mpp` client pays it; agent keys pay with `swipe pay --via mpp`. Stock MPP servers refuse smart-account payers, so a Swipe key pays MPP routes that settle through Swipe | **live** on testnet (`pnpm e2e:mpp`)                                                                                                                                                                                                                                           |
| Invoices with lines and a due date; the person billed can send a 24-hour link so someone else pays                                                                                                                                                                                                                                                                         | **live** on testnet (`pnpm e2e:web`)                                                                                                                                                                                                                                           |
| Batch payouts: CSV in, one passkey signature, the payout-batch contract reports each line paid or refused                                                                                                                                                                                                                                                                  | **live** on testnet (`pnpm e2e:move` and `pnpm e2e:web` each pay a two-line batch: one paid, one refused)                                                                                                                                                                      |
| Naira cash-out to a Nigerian bank                                                                                                                                                                                                                                                                                                                                          | **simulated**: sandbox provider, made-up rate, no money moves. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya: there is no Daya account yet, and Daya doesn't take Stellar USDC, so a live cash-out needs CCTP to another chain first |
| Money in from other chains: USDC sent to a business's account from Base Sepolia, Ethereum Sepolia, Arc testnet or Solana devnet with Circle's CCTP arrives by itself. Swipe follows all four chains, finishes the transfer on Stellar and prints it on the Today tape                                                                                                      | **built, not yet proven end to end**: the watcher, API and unit tests are done, and the watcher's reads were checked against real burns to Stellar on Base Sepolia and Solana devnet; the live gate (`pnpm e2e:cctp`) needs a Base Sepolia wallet with test ETH and USDC       |

## How to run

You need Node 22.13 or later and pnpm. No accounts, no keys, no wallet.

```bash
pnpm install
pnpm demo
```

`pnpm demo` makes its own testnet keys, starts the API and the web app, and seeds a bakery with a
day's trading. The first run takes a few minutes; then open http://localhost:3000.
[DEMO.md](DEMO.md) has a three-minute walkthrough and every check.

To work on the code instead:

```bash
pnpm setup                     # makes .env and funds testnet keys with Friendbot
pnpm check                     # types, lint, unit tests
pnpm --filter @swipe/api dev   # API on :8787
pnpm --filter @swipe/web dev   # web on :3000
```

Passkeys need a secure origin: `localhost` works; to use a phone, serve the web app over HTTPS
(any tunnel).

## On the chain

Swipe's three contracts and the transactions behind the claims above, all on Stellar testnet.
[docs/CONTRACTS.md](docs/CONTRACTS.md) explains the contracts in plain words, and
`pnpm verify:onchain` looks every one of these up again. A refused payment here is a real
transaction that failed.

<!-- proof:start (written by the gates from DEPLOYMENTS.json) -->

- **Invoice registry**: an invoice is paid once, for the exact amount. [`CBGWHKVB6TCN6GQPGTGRRD6HYA5SADOEE2X2CWHQFMJHLEAMNZHR4NJC`](https://stellar.expert/explorer/testnet/contract/CBGWHKVB6TCN6GQPGTGRRD6HYA5SADOEE2X2CWHQFMJHLEAMNZHR4NJC)
- **Spend policy**: what each staff, agent or card key may spend. [`CASQST56A6SRIBTJGCDUGGMNVOYHKQOEVJOU4IDSLMBV2S2DPBVUR42O`](https://stellar.expert/explorer/testnet/contract/CASQST56A6SRIBTJGCDUGGMNVOYHKQOEVJOU4IDSLMBV2S2DPBVUR42O)
- **Payout batch**: many payments in one call, with a result for each line. [`CABES52H3TQD4SQKACZVW6D3ON5YPVZICHBJ2QCVS23CXDCFPJQ7SI4F`](https://stellar.expert/explorer/testnet/contract/CABES52H3TQD4SQKACZVW6D3ON5YPVZICHBJ2QCVS23CXDCFPJQ7SI4F)

Transactions:

- A passkey account holding zero XLM pays an invoice. [`f4ff764bb721…`](https://stellar.expert/explorer/testnet/tx/f4ff764bb721d0f0af45d92b812b960f107ede1522b9b738b8d82ce7b7f0c27a)
- A customer swipes to pay a charge in the browser. [`9fce5b06ec33…`](https://stellar.expert/explorer/testnet/tx/9fce5b06ec33b3f2874b4f7d3e1d8fc427a7d1138d2eba9450a4e1d5ccf001a0)
- Any wallet pays by plain transfer, and it settles. [`48a88e020b1b…`](https://stellar.expert/explorer/testnet/tx/48a88e020b1b7741898cb694d350271b81a44ccb00a18257d01691bc10c82459)
- Someone else pays an invoice through a 24-hour link. [`b33632583d4b…`](https://stellar.expert/explorer/testnet/tx/b33632583d4bac0194c4eed7309265fdfd25c455e8c03d28f1fd197414016a36)
- A staff key pays inside its daily limit. [`76d17f3f6b9a…`](https://stellar.expert/explorer/testnet/tx/76d17f3f6b9a1f30e6c9a3fc0127d020ad04139aebab39acbbb84820643f6c11)
- The same key goes over its limit. **Refused**: over the limit for this period. [`fc686bfdb3e3…`](https://stellar.expert/explorer/testnet/tx/fc686bfdb3e394b8eba74a862157534c3b04928c97b1828c875323323f30ab07)
- A key pays someone who is not on its list. **Refused**: payee not on the allowlist. [`d945567b531c…`](https://stellar.expert/explorer/testnet/tx/d945567b531c3ca968145575bea0c624d5697d000575637bc91bdca2479e3e04)
- The owner freezes the key. [`2a416c149400…`](https://stellar.expert/explorer/testnet/tx/2a416c149400ddcd9b182d79148dc1c4bedf349fef6fbf8c5c694580eab5575a)
- The frozen key's next payment. **Refused**: key is frozen. [`4c07252e3e58…`](https://stellar.expert/explorer/testnet/tx/4c07252e3e589b0040511cf791dc2ae9e7bc10d05d1041ed602ae5db6477f423)
- An expired key's payment. **Refused**: key has expired or does not cover this payment. [`6f77e18f0aaa…`](https://stellar.expert/explorer/testnet/tx/6f77e18f0aaa30aed785c77ff160f1af9ede6f70d792f09a339c93330288fa98)
- An agent pays for an API route over x402. [`01141e128f11…`](https://stellar.expert/explorer/testnet/tx/01141e128f1125c29bddf7cb76824f8e49d27c0eb518af8cd50d18e228359a2d)
- An AI client pays through Swipe's MCP server. [`4f3a78c6f3e1…`](https://stellar.expert/explorer/testnet/tx/4f3a78c6f3e1821c1753191439ff1d0c06c118b15e77fc44d5342f14728d3544)
- An agent pays over MPP. [`e233c7f75bbc…`](https://stellar.expert/explorer/testnet/tx/e233c7f75bbc7ea5b1cc0544dfbba267bf67252d63a01e4d24c471a05ca0f3e3)
- One signature pays a batch: one line paid, one refused. [`8ce02af70a70…`](https://stellar.expert/explorer/testnet/tx/8ce02af70a70711c8694f1b7fe872e6a6e61fee0d99504d63c916b31cfba8a15)

<!-- proof:end -->

## The command line and the SDK

Everything the dashboard does goes through the same API, so a business can run from a terminal or
its own server. With the business's secret key:

```bash
export SWIPE_API_KEY=sk_...
pnpm swipe charge 4.50 --for "Two meat pies" --wait   # shows a QR, then PAID and the transaction
pnpm swipe invoice --to "Kola Foods" --due 2027-01-15 --line "Bread, 6, 0.50"
pnpm swipe payout staff.csv                           # drafts it; the owner signs in the dashboard
pnpm swipe today
```

`charges`, `invoices`, `payouts`, `keys` and `asks` list the rest, and `--json` gives any of them
to a script. The secret key takes payments but can't spend: only the owner's passkey, or a key
with limits, moves money out. In code, `@swipe/sdk` covers the same ground, plus webhook
signatures and `swipe.protect` for selling to agents:

```ts
import { Swipe } from '@swipe/sdk'

const swipe = new Swipe({ apiKey: process.env.SWIPE_API_KEY })
const payment = await swipe.paymentIntents.create(
  { amount: '12.50', description: 'Two meat pies' },
  { idempotencyKey: 'order-1042' },
)
// Send the customer to payment.checkout_url
```

## The web app

- `/`: the landing page. The ticket, the spending key and the code samples on it are playable
  examples that move no money; its receipts link to real testnet transactions from the gates.
- `/start`: an owner makes a business account with a passkey (one approval to create it, one
  to let Swipe issue invoices for it). Swipe pays both network fees.
- `/charge`: type an amount, show the ticket's QR or send the link. The gold "waiting" tape
  pulls away to a **PAID** stamp when the chain watcher sees the payment, with a link to the
  transaction. "Cancel this charge" closes the invoice on the chain first, so the link can't be
  paid afterwards.
- `/pay/<id>`: the customer swipes to pay. A first-time payer's passkey makes their account on
  the spot. Payers with a Stellar wallet send the exact amount to the invoice's address instead.
- `/dashboard`: today's takings, the day hour by hour (or 14 days), a live tape that prints
  payments as they land, and `/dashboard/payments`: every charge by day, filters, a CSV download
  and a detail page with the timeline and on-chain proof.
- `/dashboard/keys`: who else can spend. Staff, agent and card keys, each with a meter of what
  it spent this period; asks above a key's threshold wait here for a swipe to approve; one
  switch freezes every key. A key's page shows what it has left and its rules as the chain holds
  them, with a swipe to freeze it. See [docs/KEYS.md](docs/KEYS.md).
- `/dashboard/settings`: the business's details, and the network switch (below).

The business's secret API key stays in an httpOnly cookie; the web server adds it to API calls.
Swipe sponsors fees only for an allowlist of calls: deploying a Swipe passkey account, an
account changing its own rules, the owner's actions on its keys, a key's payment out of its
account, and paying a checkout's exact invoice.

## Testnet and mainnet

`STELLAR_NETWORK` picks the network a server runs on (testnet by default). In the web app,
**Settings → Network** switches a browser between the two. A network can be chosen once this
web server reaches a Swipe API running on it with Swipe's contracts deployed there; until then
Settings says what is missing. A business lives on one network, so each network keeps its own
sign-in. Payment links name their network (`/pay/<id>?network=mainnet`; a link without one is
testnet), so a customer's browser always opens them on the right one.

Mainnet is set up but not deployed: `DEPLOYMENTS.mainnet.json` has no Swipe contracts yet, so
Settings shows it as not set up. To run it you would deploy with a funded mainnet key
(`STELLAR_NETWORK=mainnet pnpm deploy:contracts`), start a second API with
`STELLAR_NETWORK=mainnet`, its own `DATABASE_PATH`, `API_PORT` and `STELLAR_RPC_URL`, and give
the web app `API_URL_MAINNET` and `STELLAR_RPC_URL_MAINNET`.

## Agents

An agent gets a key with limits, like a staff member. `pnpm swipe pay <url>` pays any x402
endpoint from the business account: the chain checks the key's rules, and above its approval
amount the owner is asked first. A business sells to agents with one line of Hono middleware,
`swipe.protect('GET /report', '$0.05')`. Swipe's API is the x402 facilitator for both and pays
the network fee.

The same route also speaks MPP (the Machine Payments Protocol): its 402 carries an MPP `stellar`
charge challenge next to the x402 offer, and a client that sends `Accept-Payment` gets the MPP
challenge alone. The gate pays it from a plain wallet with the stock `@stellar/mpp` client.
`swipe pay --via mpp` pays MPP routes with a key. One limit: the stock `@stellar/mpp` server checks payer signatures off-chain and turns away
smart accounts, which every Swipe business is, so a Swipe key can't pay those servers; it pays MPP
routes that settle through Swipe, where the chain runs the account's own check. Details in
[docs/KEYS.md](docs/KEYS.md).

For AI clients, `pnpm swipe-mcp` is an MCP server over stdio with two tools, `swipe_key` and
`swipe_pay`. Add it to any MCP client with the key's secret:

```json
{
  "mcpServers": {
    "swipe": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/swipe", "swipe-mcp"],
      "env": { "SWIPE_KEY": "S...", "SWIPE_API_URL": "http://localhost:8787" }
    }
  }
}
```

## How the zero-XLM payment works

A passkey account is a smart contract (OpenZeppelin stellar-accounts v0.8.0). It never signs a
transaction envelope; it signs only the authorization for the exact call (`pay` this invoice,
and the USDC transfer inside it). OpenZeppelin Channels, or Swipe's own sponsor account if
Channels is unavailable, wraps that in a transaction and pays the fee. `pnpm e2e:sponsored-pay`
proves it on testnet: it checks the account holds 0 XLM before and after paying. In scripts
the passkey is a software P-256 key (`packages/chain/src/virtual-passkey.ts`) checked by the same
on-chain WebAuthn verifier; in the browser it is the device's own passkey.

## Security

Testnet only. The smart-account client kit (`smart-account-kit`), the OpenZeppelin
stellar-accounts v0.8.0 artifacts it deploys, and Swipe's own spend policy contract are **not
independently audited**. Keep value small.

## License

Apache-2.0
