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
any Stellar wallet. **In naira**, by bank transfer to a one-time account number; the business still
receives dollars. The table below says which parts are live.

## Status

| Feature                                                                                                                                                                                                                                                                                                                                                                    | Status                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invoice registry contract (pay once, emits receipt event)                                                                                                                                                                                                                                                                                                                  | **live**                                                                                                                                                                                                                                                                                                                                        |
| Passkey account pays an invoice holding zero XLM, fee sponsored                                                                                                                                                                                                                                                                                                            | **live**, in the browser (`pnpm e2e:web`) and by script (`pnpm e2e:sponsored-pay`)                                                                                                                                                                                                                                                              |
| Payment intents (Idempotency-Key, server-side prices), chain watcher, signed webhooks                                                                                                                                                                                                                                                                                      | **live** via the API and SDK (`pnpm e2e:accept`)                                                                                                                                                                                                                                                                                                |
| Payments from any wallet to the invoice's muxed address settle                                                                                                                                                                                                                                                                                                             | **live** (`pnpm e2e:accept`)                                                                                                                                                                                                                                                                                                                    |
| Hosted checkout: swipe to pay with a passkey, or pay from any Stellar wallet                                                                                                                                                                                                                                                                                               | **live** (`pnpm e2e:web` covers the passkey path)                                                                                                                                                                                                                                                                                               |
| Charge screen (keypad, QR, flips to Paid from the chain; cancel closes the invoice on-chain)                                                                                                                                                                                                                                                                               | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Dashboard: today's takings, day chart, live tape, payments list with CSV, payment detail                                                                                                                                                                                                                                                                                   | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Starter dollars for a new payer's account                                                                                                                                                                                                                                                                                                                                  | **testnet only**: 5 test USDC once per account, from Swipe's sponsor                                                                                                                                                                                                                                                                            |
| Staff / agent / card keys: limit per day, week or month, per-payment cap, payee allowlist, end date, enforced on-chain by Swipe's spend policy                                                                                                                                                                                                                             | **live** (`pnpm e2e:control`: every refusal is a real failed transaction, hashes in `DEPLOYMENTS.json`)                                                                                                                                                                                                                                         |
| Owner approval above a key's threshold (one exact payment, written on-chain); freeze one key or every key                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:control`)                                                                                                                                                                                                                                                                                                                   |
| Keys screens: asks waiting with swipe to approve, new key with passkey, key page with swipe to freeze                                                                                                                                                                                                                                                                      | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Agents pay x402 routes from the business account with a key (`pnpm swipe pay <url>`), asking the owner above the threshold                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Merchants charge agents with `swipe.protect(route, price)`; Swipe's own facilitator settles, fee sponsored                                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Run a business from the terminal: `pnpm swipe charge`, `invoice`, `payout`, `keys`, `today`, and `@swipe/sdk` for the same in code                                                                                                                                                                                                                                         | **live** (`pnpm demo:check` runs each command, and takes a payment with `swipe charge --wait`)                                                                                                                                                                                                                                                  |
| Settings: business details; switch the browser between testnet and mainnet                                                                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:web`); mainnet shows as not set up, since no mainnet contracts are deployed                                                                                                                                                                                                                                                 |
| MCP server for agent keys (`pnpm swipe-mcp`): an AI client gets `swipe_key` (limits and spend, read from the chain) and `swipe_pay` (pays x402 routes, asking the owner above the threshold)                                                                                                                                                                               | **live** (`pnpm e2e:agents` drives it through a real MCP client over stdio)                                                                                                                                                                                                                                                                     |
| Merchants charge over MPP too: the same `swipe.protect` route answers with an MPP `stellar` charge challenge, and Swipe settles it, fee sponsored. A plain Stellar wallet with the stock `@stellar/mpp` client pays it; agent keys pay with `swipe pay --via mpp`. Stock MPP servers refuse smart-account payers, so a Swipe key pays MPP routes that settle through Swipe | **live** (`pnpm e2e:mpp`)                                                                                                                                                                                                                                                                                                                       |
| Invoices with lines and a due date; the person billed can send a 24-hour link so someone else pays                                                                                                                                                                                                                                                                         | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Batch payouts: CSV in, one passkey signature, the payout-batch contract reports each line paid or refused                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:move` and `pnpm e2e:web` each pay a two-line batch: one paid, one refused)                                                                                                                                                                                                                                                  |
| Pay in naira: the checkout opens a one-time bank account for the exact amount; once the naira is final, Swipe pays the business the exact dollars through the invoice registry, which takes one payment per invoice                                                                                                                                                        | **dollar side live** (`pnpm e2e:move`, `pnpm e2e:web`). **Naira side practice**: a made-up account number and an "I've sent it" button. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya; with a Daya sandbox key it replaces the practice bank                                                          |
| Add money to an account from any crypto, by naira transfer or from a Stellar wallet: on the account's own page, in the dashboard, and in the checkout when a customer is short. Swipe credits the exact dollars through the payout contract, which refuses to pay the same top-up twice                                                                                    | **dollar side and Stellar wallets live** (`pnpm e2e:move`, `pnpm e2e:web`). **Coin side practice**: real coins and prices, with a made-up address and an "I've sent it" button, because the swap service (NEAR Intents) has no test network. Its adapter is written for mainnet and tested against a stand-in; no real coin has gone through it |
| Send money out: from a customer's own account or a shop's, to a Swipe account (by address, link or code) or any Stellar wallet. Swipe refuses addresses where the money would be lost, and the browser checks the transfer is the one asked for before the passkey signs it                                                                                                | **live** (`pnpm e2e:move`, `pnpm e2e:web`)                                                                                                                                                                                                                                                                                                      |
| Withdraw to a Nigerian bank, or to a wallet on another network: it shows what arrives, refuses an address of the wrong network, and takes one passkey signature                                                                                                                                                                                                            | **dollar side live** (`pnpm e2e:web`): the dollars leave the account on-chain. **The far side is a preview**: nothing reaches the bank or the other network yet, the naira rate is made up, and the screen says so before the swipe. Off on mainnet                                                                                             |
| Naira cash-out to a Nigerian bank                                                                                                                                                                                                                                                                                                                                          | **simulated**: sandbox provider, made-up rate, no money moves. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya: there is no Daya account yet, and Daya doesn't take Stellar USDC, so a live cash-out needs CCTP to another chain first                                                                  |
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
- A customer swipes to pay a charge in the browser. [`10de238f1b7a…`](https://stellar.expert/explorer/testnet/tx/10de238f1b7a656943538470c7711f8a8b1d5ef1403ffe35cd4e89e13fa791bc)
- Any wallet pays by plain transfer, and it settles. [`68694b55eeaf…`](https://stellar.expert/explorer/testnet/tx/68694b55eeafb6497319813f33420feb87a303d7a3cac985b936d26574e4bd79)
- A customer pays in naira (practice bank side), the shop gets USDC. [`3b2d81f59c0b…`](https://stellar.expert/explorer/testnet/tx/3b2d81f59c0b3130cbd6b5ac160f413720e0175b0a8075787e63d062c63bda70)
- Money added from another coin (practice coin side) lands as USDC. [`52f6fbaad061…`](https://stellar.expert/explorer/testnet/tx/52f6fbaad061cfd1c2799fd3492a3eb95a4c3b9dd1eef34ea1d3d1d922299672)
- An owner sends money to someone else, with no fee. [`f787aa2d7317…`](https://stellar.expert/explorer/testnet/tx/f787aa2d731720ef693141f157604dd9c5b8716c137a59385af3b2ef64081eae)
- Someone else pays an invoice through a 24-hour link. [`6e967ae6cac0…`](https://stellar.expert/explorer/testnet/tx/6e967ae6cac063d905d10a4c7e22bf80f1ba56850b9e2dda831dc19ebb30f0f5)
- A staff key pays inside its daily limit. [`7fcc7475faee…`](https://stellar.expert/explorer/testnet/tx/7fcc7475faeecb49b3bcb88950f8c796c722303a24e881556a1b40bf3d4ef44a)
- The same key goes over its limit. **Refused**: over the limit for this period. [`056ac2209bf7…`](https://stellar.expert/explorer/testnet/tx/056ac2209bf78d28ab36e7d60892f0831fb1169bacc2ee00bda79b13326d424d)
- A key pays someone who is not on its list. **Refused**: payee not on the allowlist. [`373f81a11659…`](https://stellar.expert/explorer/testnet/tx/373f81a116599ff65ee356ff8d62c45135d00a9dc3364e7e8ed7d1d723776c10)
- The owner freezes the key. [`536a7d057020…`](https://stellar.expert/explorer/testnet/tx/536a7d057020848a7201b2adc1cdd0c2ab6b4c1091dc84196270ade1848180f3)
- The frozen key's next payment. **Refused**: key is frozen. [`93d6d65ca1be…`](https://stellar.expert/explorer/testnet/tx/93d6d65ca1be46187727464cf4539eab32debd498f10ac4935a16d8afaadf870)
- An expired key's payment. **Refused**: key has expired or does not cover this payment. [`f1a2975f5192…`](https://stellar.expert/explorer/testnet/tx/f1a2975f5192236b8f89fe6df4568e6229cdd09b85e182527a8d705636daebcd)
- An agent pays for an API route over x402. [`4c9feb14b06b…`](https://stellar.expert/explorer/testnet/tx/4c9feb14b06b5debecff9a59da4db32c61f84df78b4d1792d2986fc701381a05)
- An AI client pays through Swipe's MCP server. [`5f85d58187cf…`](https://stellar.expert/explorer/testnet/tx/5f85d58187cf6fe07a9825fb072baeb2da95f82cdd124569583dadae99e63046)
- An agent pays over MPP. [`986a5ff8f722…`](https://stellar.expert/explorer/testnet/tx/986a5ff8f722444999c67b3bc0d6f1619d22b5b0bdc9e25cec3de3cd6f4ad9e9)
- One signature pays a batch: one line paid, one refused. [`acf5bd92fdbd…`](https://stellar.expert/explorer/testnet/tx/acf5bd92fdbd880051e79adb6fc060b8918c0530240c9a4e80d878b068ea827f)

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
  Or they pick **Naira**, get an account number and an exact amount, and send it from their bank
  app; the page turns to Paid when the business has its dollars.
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
a live Daya key and a balance of USDC to pay businesses from.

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

Apache-2.0. The coin and network logos in `apps/web/public/logos` are from
[web3icons](https://github.com/0xa3k5/web3icons) (MIT) and belong to their owners.
