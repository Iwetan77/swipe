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

- A passkey account holding zero XLM pays an invoice. [`7a405efbc23c…`](https://stellar.expert/explorer/testnet/tx/7a405efbc23c958b61703e1f2390f79b9c4bd66020379052b1533df09685e769)
- A customer swipes to pay a charge in the browser. [`617b147a596f…`](https://stellar.expert/explorer/testnet/tx/617b147a596f1f833237d5fd323cdc72442087cce85d93310aea57a25edc7dee)
- Any wallet pays by plain transfer, and it settles. [`13d5f8ede1ab…`](https://stellar.expert/explorer/testnet/tx/13d5f8ede1ab9b7e4e06fc7aa5a91a5a692a1601013dacb6dc33e890db04d8e8)
- A customer pays in naira (practice bank side), the shop gets USDC. [`efc9245f129e…`](https://stellar.expert/explorer/testnet/tx/efc9245f129e6380e15001e827ef1e4c6d52073c2129ac735d69a40f19fa38a3)
- Money added from another coin (practice coin side) lands as USDC. [`7db9bff352f0…`](https://stellar.expert/explorer/testnet/tx/7db9bff352f0309911257757fd067dcc2d18c5aeb23bdc36c19f576abd3b1199)
- An owner sends money to someone else, with no fee. [`69ebcdc48ba6…`](https://stellar.expert/explorer/testnet/tx/69ebcdc48ba615c76aef0c49ef4eb8e9f3afc232e8179ba4bdb2924adfccd497)
- Someone else pays an invoice through a 24-hour link. [`1fd49d4141bc…`](https://stellar.expert/explorer/testnet/tx/1fd49d4141bc4b51ab49646c2c5c11cbfd33d6ef7f106f49a8866aba46f31141)
- A staff key pays inside its daily limit. [`c47dadd11611…`](https://stellar.expert/explorer/testnet/tx/c47dadd116119bc3d0c95fd1de11dd6715c526874b143e4c6c4d8731706c9db8)
- The same key goes over its limit. **Refused**: over the limit for this period. [`e2476d37ef3e…`](https://stellar.expert/explorer/testnet/tx/e2476d37ef3e00594a1bbb78332f32dd216f26a52131159bb54b398d674e555f)
- A key pays someone who is not on its list. **Refused**: payee not on the allowlist. [`2a656e604214…`](https://stellar.expert/explorer/testnet/tx/2a656e604214231bac5317bfd14c4df98788b6a6a3c6a21d67460403b206e1e4)
- The owner freezes the key. [`14e0beb623f4…`](https://stellar.expert/explorer/testnet/tx/14e0beb623f4ec18f6c21fc1d9cbef3c80155a5c44d6265ad26350a4b960bfa0)
- The frozen key's next payment. **Refused**: key is frozen. [`848656acc40e…`](https://stellar.expert/explorer/testnet/tx/848656acc40e9b0603a149173862189151366f20cb6f6e077ce580c2cc64569e)
- An expired key's payment. **Refused**: key has expired or does not cover this payment. [`7d38e7f0902c…`](https://stellar.expert/explorer/testnet/tx/7d38e7f0902c5057129e86b74d2a3b2e124484de476dd2444462f5f38b60940b)
- An agent pays for an API route over x402. [`02735d06a75a…`](https://stellar.expert/explorer/testnet/tx/02735d06a75ac21d2b909aec68f98c31c790dd28410080eeed545a54cefb28ad)
- An AI client pays through Swipe's MCP server. [`48644993dd9e…`](https://stellar.expert/explorer/testnet/tx/48644993dd9e896f937a5d2147dd7a85e946faf845b2dc63acd2a6c449baa4b5)
- An agent pays over MPP. [`43f7efee9147…`](https://stellar.expert/explorer/testnet/tx/43f7efee914779948daac915a69ec8d2f966486a9ac0fbf3e323cc949b50b03a)
- One signature pays a batch: one line paid, one refused. [`e6fdd106b2e2…`](https://stellar.expert/explorer/testnet/tx/e6fdd106b2e27e3ee78e24b4aa91e6a4240113afe6f1c4bedde8e62ceb4d848f)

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
