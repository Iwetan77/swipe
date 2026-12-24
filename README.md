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
| Hosted checkout in the business's own colour: swipe to pay with a passkey, or pay from any Stellar wallet                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:web` covers the passkey path)                                                                                                                                                                                                                                                                                               |
| Charge screen (keypad, QR, flips to Paid from the chain; cancel closes the invoice on-chain)                                                                                                                                                                                                                                                                               | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Dashboard: today's takings, day chart, live tape, payments list with CSV, payment detail                                                                                                                                                                                                                                                                                   | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Starter dollars for a new payer's account                                                                                                                                                                                                                                                                                                                                  | **testnet only**: 5 test USDC once per account, from Swipe's sponsor                                                                                                                                                                                                                                                                            |
| Staff / agent / card keys: limit per day, week or month, per-payment cap, payee allowlist, end date, enforced on-chain by Swipe's spend policy                                                                                                                                                                                                                             | **live** (`pnpm e2e:control`: every refusal is a real failed transaction, hashes in `DEPLOYMENTS.json`)                                                                                                                                                                                                                                         |
| Owner approval above a key's threshold (one exact payment, written on-chain); freeze one key or every key                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:control`)                                                                                                                                                                                                                                                                                                                   |
| Keys screens: asks waiting with swipe to approve, new key with passkey, key page with swipe to freeze                                                                                                                                                                                                                                                                      | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Agents pay x402 routes from the business account with a key (`pnpm swipe pay <url>`), asking the owner above the threshold                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Merchants charge agents with `swipe.protect(route, price)`; Swipe's own facilitator settles, fee sponsored                                                                                                                                                                                                                                                                 | **live** (`pnpm e2e:agents`)                                                                                                                                                                                                                                                                                                                    |
| Run a business from the terminal: `pnpm swipe charge`, `invoice`, `payout`, `keys`, `today`, and `@swipe/sdk` for the same in code                                                                                                                                                                                                                                         | **live** (`pnpm demo:check` runs each command, and takes a payment with `swipe charge --wait`)                                                                                                                                                                                                                                                  |
| Settings: business details; the colour of the page customers pay on; light or dark; switch the browser between testnet and mainnet                                                                                                                                                                                                                                         | **live** (`pnpm e2e:web`); mainnet shows as not set up, since no mainnet contracts are deployed                                                                                                                                                                                                                                                 |
| MCP server for agent keys (`pnpm swipe-mcp`): an AI client gets `swipe_key` (limits and spend, read from the chain) and `swipe_pay` (pays x402 routes, asking the owner above the threshold)                                                                                                                                                                               | **live** (`pnpm e2e:agents` drives it through a real MCP client over stdio)                                                                                                                                                                                                                                                                     |
| Merchants charge over MPP too: the same `swipe.protect` route answers with an MPP `stellar` charge challenge, and Swipe settles it, fee sponsored. A plain Stellar wallet with the stock `@stellar/mpp` client pays it; agent keys pay with `swipe pay --via mpp`. Stock MPP servers refuse smart-account payers, so a Swipe key pays MPP routes that settle through Swipe | **live** (`pnpm e2e:mpp`)                                                                                                                                                                                                                                                                                                                       |
| Take payments inside another app or website: `swipe.js` opens checkout in a window over the page, or goes there and comes back where a window can't open; a signed webhook says when it's paid                                                                                                                                                                             | **live** (`pnpm e2e:web` runs [a shop on its own address](examples/shop))                                                                                                                                                                                                                                                                       |
| Payment links: one address with a price, or an amount the customer types, that any number of people can pay                                                                                                                                                                                                                                                                | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Invoices with lines and a due date; the person billed can send a 24-hour link so someone else pays                                                                                                                                                                                                                                                                         | **live** (`pnpm e2e:web`)                                                                                                                                                                                                                                                                                                                       |
| Batch payouts: CSV in, one passkey signature, the payout-batch contract reports each line paid or refused                                                                                                                                                                                                                                                                  | **live** (`pnpm e2e:move` and `pnpm e2e:web` each pay a two-line batch: one paid, one refused)                                                                                                                                                                                                                                                  |
| Pay in naira: the checkout opens a one-time bank account for the exact amount; once the naira is final, Swipe pays the business the exact dollars through the invoice registry, which takes one payment per invoice                                                                                                                                                        | **dollar side live** (`pnpm e2e:move`, `pnpm e2e:web`). **Naira side practice**: a made-up account number and an "I've sent it" button. The Daya adapter follows Daya's docs and is tested against a stand-in, not against Daya; with a Daya sandbox key it replaces the practice bank                                                          |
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
- A customer swipes to pay a charge in the browser. [`9315c07b906b…`](https://stellar.expert/explorer/testnet/tx/9315c07b906b9424d27b366dee64df9eb05139ef49177e6c3a5ea0d6b0a05ef8)
- Any wallet pays by plain transfer, and it settles. [`bef23ac3e039…`](https://stellar.expert/explorer/testnet/tx/bef23ac3e039869f5aaa3350568cd33f15284935b6d55fea819065135c86e27d)
- A customer pays in naira (practice bank side), the shop gets USDC. [`f3f53616afe1…`](https://stellar.expert/explorer/testnet/tx/f3f53616afe171421670541acdbed747111547a518179c828c87f950fd05f0d9)
- Money added from another coin (practice coin side) lands as USDC. [`5ddd87372216…`](https://stellar.expert/explorer/testnet/tx/5ddd873722169eba66a3d8df19c73dd244be49f798ceb1bc2163201733f89a36)
- An owner sends money to someone else, with no fee. [`fa17ab155612…`](https://stellar.expert/explorer/testnet/tx/fa17ab155612d4e27ef532e558d386ac1fc0565ea77a7e834e14cc0f8fad098c)
- Someone else pays an invoice through a 24-hour link. [`aad60768c253…`](https://stellar.expert/explorer/testnet/tx/aad60768c253e10491dca77e05e8205bbf50281c39a1f48c4a770538601fe62e)
- A staff key pays inside its daily limit. [`ade520573a5c…`](https://stellar.expert/explorer/testnet/tx/ade520573a5ce0c4dd43ab6591e806f750290ef14938eb3025b9147fafc23d5e)
- The same key goes over its limit. **Refused**: over the limit for this period. [`e990bef608db…`](https://stellar.expert/explorer/testnet/tx/e990bef608dbea0fc12b9f220aaad342f8f69860f3af2fb53778eb23bd4c3c08)
- A key pays someone who is not on its list. **Refused**: payee not on the allowlist. [`3ee57b77ecdd…`](https://stellar.expert/explorer/testnet/tx/3ee57b77ecddaf85cb28fc4a3429c7c980d41e2f137c7d4a3ceccd6c044d831a)
- The owner freezes the key. [`e85ae4d38896…`](https://stellar.expert/explorer/testnet/tx/e85ae4d3889675b66934d11a831f03d2c0a564d5575f3837112ad690b6f3856f)
- The frozen key's next payment. **Refused**: key is frozen. [`afc053fc79ad…`](https://stellar.expert/explorer/testnet/tx/afc053fc79ada61ea072fefe01599bd775b147e55f232ccab870c1f6e539bd94)
- An expired key's payment. **Refused**: key has expired or does not cover this payment. [`f50607a19c64…`](https://stellar.expert/explorer/testnet/tx/f50607a19c64d820be43e0a8a4b8ab6ee76fa6baffbdae3fa085d035be8be258)
- An agent pays for an API route over x402. [`c124b0ffc2bf…`](https://stellar.expert/explorer/testnet/tx/c124b0ffc2bf19b7b57a2c65f0dc594c9c613b7f46dddd2630f689013cee2262)
- An AI client pays through Swipe's MCP server. [`1031c0789e5d…`](https://stellar.expert/explorer/testnet/tx/1031c0789e5d5a63548a3aeee6ca28825516597b46ce7d4e76dabe85923eb1d4)
- An agent pays over MPP. [`4cfb170490af…`](https://stellar.expert/explorer/testnet/tx/4cfb170490af5cc2ee0f723f2a5b7e1f84abb66a4035abeaf6d9c225af384c30)
- One signature pays a batch: one line paid, one refused. [`ca17b8f6f583…`](https://stellar.expert/explorer/testnet/tx/ca17b8f6f58307d080041bdf0db08e60e620b484d8cb2abe2fd6a04a09059d38)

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
  app; the page turns to Paid when the business has its dollars.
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
