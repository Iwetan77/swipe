# Swipe

**Just swipe it.** Try it at [justswipe.vercel.app](https://justswipe.vercel.app).

Swipe is a business account on Stellar. A shop types an amount on its phone and shows a QR code.
The customer standing there scans it, the payment page opens, and they swipe to pay. **The customer
installs nothing**: their fingerprint or face makes their account on the spot. There is no card
machine, and Swipe pays every network fee, so nobody needs XLM to pay or get paid.

The same link works across the counter or across the world. The business then decides who and what
can spend its dollars, and pays people out.

![Swipe's landing page, with a ticket you can swipe](docs/screenshots/home-1440.png)

|                       Charge                       |                 Pay in dollars                 |                   Pay in naira                    |                    Dashboard                     |
| :------------------------------------------------: | :--------------------------------------------: | :-----------------------------------------------: | :----------------------------------------------: |
| ![Charge](docs/screenshots/charge-waiting-390.png) | ![Checkout](docs/screenshots/checkout-390.png) | ![Naira](docs/screenshots/checkout-naira-390.png) | ![Dashboard](docs/screenshots/dashboard-390.png) |

> Built for Stellar Hacks: Full Orbit. The status table below says exactly what runs today.
> Anything not marked **live** is not claimed. Live means on Stellar testnet: mainnet is supported in the
> code but Swipe's contracts are not deployed there yet.

## Who it is for

Small and mid-size businesses, starting in Africa:

- **Shops, stalls, salons and restaurants** that take payment face to face. A phone is the whole
  counter: the customer scans, swipes and leaves, and the screen turns to PAID when the payment is
  on the chain.
- **Anyone who sells from a distance** and gets paid from abroad, with the same payment sent as a
  link or an invoice.
- **Businesses that hold dollars** and pay staff, suppliers and, more and more, AI agents, each
  inside limits the owner sets.

Customers choose how to pay. **In dollars** (USDC), from the account their fingerprint makes or from
any Stellar wallet. **In naira**, by bank transfer to a one-time account number. **With crypto**, by
sending whichever coin they hold to a one-time address. The business sets a price in dollars and
receives dollars each time. The table below says which parts are live.

## Status

| Feature                                                                                                                                                                                                                                                                                                                                                                    | Status                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invoice registry contract (pay once, emits receipt event)                                                                                                                                                                                                                                                                                                                  | **live**                                                                                                                                                                                                                                                                                                                                        |
| Passkey account pays an invoice holding zero XLM, fee sponsored                                                                                                                                                                                                                                                                                                            | **live**, in the browser (`pnpm e2e:web`) and by script (`pnpm e2e:sponsored-pay`)                                                                                                                                                                                                                                                              |
| Payment intents (Idempotency-Key, server-side prices), chain watcher, signed webhooks                                                                                                                                                                                                                                                                                      | **live** via the API and SDK (`pnpm e2e:accept`)                                                                                                                                                                                                                                                                                                |
| Payments from any wallet to the invoice's muxed address settle                                                                                                                                                                                                                                                                                                             | **live** (`pnpm e2e:accept`)                                                                                                                                                                                                                                                                                                                    |
| Hosted checkout: swipe to pay with a passkey, or pay from any Stellar wallet                                                                                                                                                                                                                                                                                               | **live** (`pnpm e2e:web` covers the passkey path)                                                                                                                                                                                                                                                                                               |
| Shake the phone to pay, beside the swipe: the same passkey check follows, so a shake alone moves nothing. iPhones ask once before a page may feel movement                                                                                                                                                                                                                 | **live** (`pnpm e2e:web`, with made-up movement; not yet tried on every kind of phone)                                                                                                                                                                                                                                                          |
| Charge screen (keypad, QR, flips to Paid from the chain; cancel closes the invoice on-chain)                                                                                                                                                                                                                                                                               | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Dashboard: today's takings, day chart, live tape, payments list with CSV, payment detail                                                                                                                                                                                                                                                                                   | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Starter dollars for a new payer's account                                                                                                                                                                                                                                                                                                                                  | **testnet only**: 5 test USDC once per account, from Swipe's sponsor                                                                                                                                                                                                                                                                            |
| Staff / agent / card keys: limit per day, week or month, per-payment cap, payee allowlist, end date, enforced on-chain by Swipe's spend policy                                                                                                                                                                                                                             | **live** (`pnpm e2e:control`: every refusal is a real failed transaction, hashes in `DEPLOYMENTS.json`)                                                                                                                                                                                                                                         |
| Owner approval above a key's threshold (one exact payment, written on-chain); freeze one key or every key                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:control`)                                                                                                                                                                                                                                                                                                                   |
| Keys screens: asks waiting with swipe to approve, new key with passkey, key page with swipe to freeze                                                                                                                                                                                                                                                                      | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Agents pay a business’s ordinary Swipe links with a key: a checkout, an invoice or a payment link, asking the owner above the threshold                                                                                                                                                                                                                                    | **live** (`pnpm e2e:agent-links`, with the packed program the site hands out)                                                                                                                                                                                                                                                                   |
| Agents pay x402 routes from the business account with a key (`pnpm swipe pay <url>`), asking the owner above the threshold                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Merchants charge agents with `swipe.protect(route, price)`; Swipe's own facilitator settles, fee sponsored                                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Run a business from the terminal: `pnpm swipe charge`, `invoice`, `payout`, `keys`, `today`, and `@swipe/sdk` for the same in code                                                                                                                                                                                                                                         | **live** (`pnpm demo:check` runs each command, and takes a payment with `swipe charge --wait`)                                                                                                                                                                                                                                                  |
| Settings: business details; light or dark; switch the browser between testnet and mainnet                                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:web`); mainnet shows as not set up, since no mainnet contracts are deployed                                                                                                                                                                                                                                                 |
| MCP server for agent keys (one block to paste, no clone): an AI client gets `swipe_key` (limits and spend, read from the chain) and `swipe_pay` (pays Swipe links and x402 routes, asking the owner above the threshold)                                                                                                                                                   | **live** (`pnpm e2e:agents` drives it through a real MCP client over stdio)                                                                                                                                                                                                                                                                     |
| Merchants charge over MPP too: the same `swipe.protect` route answers with an MPP `stellar` charge challenge, and Swipe settles it, fee sponsored. A plain Stellar wallet with the stock `@stellar/mpp` client pays it; agent keys pay with `swipe pay --via mpp`. Stock MPP servers refuse smart-account payers, so a Swipe key pays MPP routes that settle through Swipe | **live** (`pnpm e2e:mpp`)                                                                                                                                                                                                                                                                                                                       |
| Take payments inside another app or website: `swipe.js` opens checkout in a window over the page, or goes there and comes back where a window can't open; the app picks checkout's colour, corners and light or dark; a signed webhook says when it's paid                                                                                                                 | **live** (`pnpm e2e:web` runs [a shop on its own address](examples/shop))                                                                                                                                                                                                                                                                       |
| Payment links: one address with a price, or an amount the customer types, that any number of people can pay                                                                                                                                                                                                                                                                | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Invoices with lines and a due date; the person billed can send a 24-hour link so someone else pays                                                                                                                                                                                                                                                                         | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Refunds: send back a payment, in full or in part, to who paid it, with one passkey swipe                                                                                                                                                                                                                                                                                   | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Receipts to share, and a picture of the ticket when a pay link or receipt is posted in a chat                                                                                                                                                                                                                                                                              | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Batch payouts: CSV in, one passkey signature, the payout-batch contract reports each line paid or refused                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:move` and `pnpm e2e:web` each pay a two-line batch: one paid, one refused)                                                                                                                                                                                                                                                  |
| Pay in naira: the checkout opens a one-time bank account for the exact amount; once the naira is final, Swipe pays the business the exact dollars through the invoice registry, which takes one payment per invoice                                                                                                                                                        | **dollar side live** (`pnpm e2e:move`, `pnpm e2e:web`). **Naira side practice**: a made-up account number and an "I've sent it" button. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya; with a Daya sandbox key it replaces the practice bank                                                          |
| Pay with crypto: the customer picks a coin and sends the amount shown to a one-time address, with no account. The swap service is asked for the exact dollars, and Swipe pays the business through the invoice registry, which takes one payment per invoice                                                                                                               | **dollar side live** (`pnpm e2e:web`). **Coin side practice**, like adding money below: the swap service (NEAR Intents) has no test network, so no real coin has gone through it. It can also set a smallest amount for a coin: on 25 December 2026 that was $100 for USDT on Tron                                                              |
| Add money to an account from any crypto, by naira transfer or from a Stellar wallet: on the account's own page, in the dashboard, and inside the checkout before they pay. Swipe credits the exact dollars through the payout contract, which refuses to pay the same top-up twice                                                                                         | **dollar side and Stellar wallets live** (`pnpm e2e:move`, `pnpm e2e:web`). **Coin side practice**: real coins and prices, with a made-up address and an "I've sent it" button, because the swap service (NEAR Intents) has no test network. Its adapter is written for mainnet and tested against a stand-in; no real coin has gone through it |
| Send money out: from a customer's own account or a shop's, to a Swipe account (by address, link or code) or any Stellar wallet. Swipe refuses addresses where the money would be lost, and the browser checks the transfer is the one asked for before the passkey signs it                                                                                                | **live** (`pnpm e2e:move`, `pnpm e2e:web`)                                                                                                                                                                                                                                                                                                      |
| Withdraw to a Nigerian bank, or to a wallet on another network: it shows what arrives, refuses an address of the wrong network, and takes one passkey signature                                                                                                                                                                                                            | **dollar side live** (`pnpm e2e:web`): the dollars leave the account on-chain. **The far side is a preview**: nothing reaches the bank or the other network yet, the naira rate is made up, and the screen says so before the swipe. Off on mainnet                                                                                             |
| Naira cash-out to a Nigerian bank                                                                                                                                                                                                                                                                                                                                          | **simulated**: sandbox provider, made-up rate, no money moves. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya: no Daya key is connected yet, and Daya doesn't take Stellar USDC, so a live cash-out needs CCTP to another chain first                                                                  |
| Money in from other chains: USDC sent to a business's account from Base Sepolia, Ethereum Sepolia, Arc testnet or Solana devnet with Circle's CCTP arrives by itself. Swipe follows all four chains, finishes the transfer on Stellar and prints it on the Today tape                                                                                                      | **built, not yet proven end to end**: the watcher, API and unit tests are done, and the watcher's reads were checked against real burns to Stellar on Base Sepolia and Solana devnet; the live gate (`pnpm e2e:cctp`) needs a Base Sepolia wallet with test ETH and USDC                                                                        |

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

[docs/HOSTING.md](docs/HOSTING.md) puts it online, with one address for the site and the API.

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

- A passkey account holding zero XLM pays an invoice. [`95dd70eb9b11…`](https://stellar.expert/explorer/testnet/tx/95dd70eb9b11d3c567dbf8d06375075695924da799d3c0dae0aa42f67c43f85a)
- A customer swipes to pay a charge in the browser. [`64b8481314d6…`](https://stellar.expert/explorer/testnet/tx/64b8481314d6c6a3dccc42ccf8664c1f66d1505efb49225574f2daa424588e08)
- Any wallet pays by plain transfer, and it settles. [`b312f134dd2e…`](https://stellar.expert/explorer/testnet/tx/b312f134dd2eed334d5afa9a03d6a9278a0594c14724b881b03b625c83010a81)
- A customer pays in naira (practice bank side), the shop gets USDC. [`1652c99445e8…`](https://stellar.expert/explorer/testnet/tx/1652c99445e85250a25411fe460a707db0fdc5fa77610591412fcf303d230545)
- Money added from another coin (practice coin side) lands as USDC. [`bb2bdfbc5150…`](https://stellar.expert/explorer/testnet/tx/bb2bdfbc515036981104e8be70e6b103eec35b06b1e7e62d70b10872ae584e4b)
- An owner sends money to someone else, with no fee. [`4456771ca2c5…`](https://stellar.expert/explorer/testnet/tx/4456771ca2c53f3725cdac1fbadf20ea0ff8a3db8810cc71d2c28cd5e67701cf)
- Someone else pays an invoice through a 24-hour link. [`331fb1a51a97…`](https://stellar.expert/explorer/testnet/tx/331fb1a51a978f9bfd257eabcb86a1861118a42bf957425e40811f27fedfdfc5)
- A staff key pays inside its daily limit. [`5a63ac6faeb0…`](https://stellar.expert/explorer/testnet/tx/5a63ac6faeb025ca1e60ce9f56676b28e748a3e3924c952b9a4176d901e0f75e)
- The same key goes over its limit. **Refused**: over the limit for this period. [`579972f2a65e…`](https://stellar.expert/explorer/testnet/tx/579972f2a65e3535767ae254d898cc7f1ce2443cbf51d6c413adce2f41a83ae1)
- A key pays someone who is not on its list. **Refused**: payee not on the allowlist. [`7da529ca21f0…`](https://stellar.expert/explorer/testnet/tx/7da529ca21f0079982e4d61c37340446e6940a29ebf06c63928e6cb9b3185e70)
- The owner freezes the key. [`5ea163169096…`](https://stellar.expert/explorer/testnet/tx/5ea163169096a93acd59c0cd9698f7adc4cd91e523ce544c2a4d0835b2fba26e)
- The frozen key's next payment. **Refused**: key is frozen. [`2e350c58d0b8…`](https://stellar.expert/explorer/testnet/tx/2e350c58d0b8e37169f5b5bb803cc0105063183383a7359c7cfa5ff006c3b81c)
- An expired key's payment. **Refused**: key has expired or does not cover this payment. [`dcdc7fa231ed…`](https://stellar.expert/explorer/testnet/tx/dcdc7fa231edc580726e59e61101851f8d86d74f1bb02f85bde9eca403a23074)
- An agent pays for an API route over x402. [`5e2d8b5c1713…`](https://stellar.expert/explorer/testnet/tx/5e2d8b5c17135542bfbe33dd48383144e3da4e0ae7a3a3f3dc642585b6f66710)
- An AI client pays through Swipe's MCP server. [`d3e7680a8f7d…`](https://stellar.expert/explorer/testnet/tx/d3e7680a8f7de616f1b6ea022be56e5a3905983740a01d8f2d8c7abf2d044c6a)
- An agent pays over MPP. [`3802ddd22f0b…`](https://stellar.expert/explorer/testnet/tx/3802ddd22f0b1efda3f1d48cf6c23105c6a5b7c033b91eec45aed70d8d6cc93b)
- One signature pays a batch: one line paid, one refused. [`cc30b5d1950d…`](https://stellar.expert/explorer/testnet/tx/cc30b5d1950da2b2b171085078b80d3e04ab81bf4db3f95f3b5c1cef5190abd2)

<!-- proof:end -->

## The command line and the SDK

Everything the dashboard does goes through the same API, so a business can run from a terminal or
its own server. With the business's secret key:

```bash
export SWIPE_API_KEY=sk_...
pnpm swipe charge 4.50 --for "Two meat pies" --wait   # shows a QR, then PAID and the transaction
pnpm swipe link "Logo design" --amount 350            # one address any number of people can pay
pnpm swipe invoice --to "Kola Foods" --due 2027-01-15 --line "Bread, 6, 0.50"
pnpm swipe payout staff.csv                           # drafts it; the owner signs in the dashboard
pnpm swipe today
```

`charges`, `links`, `invoices`, `payouts`, `keys` and `asks` list the rest, and `--json` gives any of them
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
// Open payment.checkout_url with swipe.js, or send the customer there
```

[docs/APPS.md](docs/APPS.md) takes a payment inside your own site, start to finish.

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
  Or they pick **Naira**, get an account number and an exact amount, and send it from their bank
  app; or **Crypto**, pick a coin and send the amount shown. The page turns to Paid when the
  business has its dollars.
- `/dashboard`: today's takings, the day hour by hour (or 14 days), a live tape that prints
  payments as they land, and `/dashboard/payments`: every charge by day, filters, a CSV download
  and a detail page with the timeline and on-chain proof.
- `/dashboard/links` and `/l/<name>`: payment links. The business makes one and shares it; each
  customer who opens it gets a payment of their own, with the business's price or an amount they
  type. The link's page fills with who paid as they pay, and turns off with one press.
- `/developers`, from the landing page: keys for the business's own apps, the webhook address and its
  signing secret, and the code to paste. An app's key takes payments; it can't make or end keys.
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

Swipe's contracts are not on mainnet yet, so Settings shows it as not set up. Going there takes a
funded deployer key and a mainnet RPC address:

```bash
export STELLAR_NETWORK=mainnet STELLAR_RPC_URL=https://... SWIPE_DEPLOYER_SECRET=S...
pnpm deploy:contracts --check   # the price, from the network itself; sends nothing
pnpm deploy:contracts --yes     # deploys, and records each contract as it lands
```

On 23 December 2026 the check asked for 46 XLM in the account. The network keeps less than it asks
for: a trial upload was charged 13% under its price, so expect to spend about 36 XLM. After that a
sale costs Swipe about 0.27 XLM in fees, most of it for storing the charge. Then run a second API with `STELLAR_NETWORK=mainnet`, its own database, port and a funded
`SWIPE_SPONSOR_SECRET`, and give the web app `API_URL_MAINNET` and `STELLAR_RPC_URL_MAINNET`. On
mainnet there are no starter dollars, cash-out is off, USDC from other chains is off, and naira needs
a live Daya key. Naira and crypto both need a balance of USDC to pay businesses from, and crypto needs
`NEAR_INTENTS_REFUND_ACCOUNT`.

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

For AI clients there is an MCP server with two tools, `swipe_key` and `swipe_pay`. `swipe_pay` pays
any Swipe checkout, invoice or payment link, and any x402 or MPP route. Paste this into the client's
MCP settings with an agent key's secret; the Keys page fills it in for you:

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

From a clone, `pnpm swipe-mcp` starts the same server.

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

Apache-2.0. The coin and network logos in `apps/web/public/logos` are from
[web3icons](https://github.com/0xa3k5/web3icons) (MIT) and belong to their owners.
