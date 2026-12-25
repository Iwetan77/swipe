# Demo

The live site is https://justswipe.vercel.app: open a shop at `/start` with your fingerprint, charge
$4.50, and pay it from another phone. To run everything on your own machine instead:

Everything here runs on Stellar testnet with test USDC. Swipe pays every network fee.

## One command

```bash
pnpm install
pnpm demo
```

`pnpm demo` makes `.env` and funds the testnet keys if they're missing, builds the web app, and
starts the API on :8787 and the web app on :3000. The first time, it also seeds **Ada's Bakery**
(about two minutes):

- three charges paid by a customer's passkey;
- one invoice paid and one still open;
- a payout that paid one helper and was refused for the other, whose brand-new address can't
  hold USDC yet;
- one naira cash-out through the sandbox provider. **Simulated**: no money moves.

It also serves two routes the bakery sells to agents over x402: `/prices` for $0.05 and
`/orders` for $0.15, on :8790.

It opens **Corner Goods** too, an ordinary shop that takes payments with Swipe, on :4100. Press Buy:
Swipe's checkout opens over the shop in the shop's own green, you pay, and the shop says thank you.
Its code is [`examples/shop`](examples/shop): one server file and one page.

The payments, the invoice and the payout are real testnet transactions. The bakery stays in
`data/demo.db`, so later runs start in seconds. Add `--no-build` to skip the build.

To look around the bakery, open http://localhost:3000/start, open "Already have a Swipe
business key?" and paste the key `pnpm demo` prints. The bakery's owner passkey lives in the
script, so for anything the owner signs (keys, payouts), make your own business at `/start`. It
takes two passkey approvals.

## The walkthrough (about three minutes)

Use two screens: a laptop for the dashboard and a phone, or a narrow browser window, for the
counter. Passkeys need `localhost` or HTTPS, so reach the phone through any HTTPS tunnel.

Start at http://localhost:3000. The ticket on the landing page swipes, and the key further down
can be overspent; both are examples and move no money.

1. **Open a business** (0:00). At `/start`, type a name and approve twice with a passkey. Swipe pays the
   fees, so the account never needs XLM.
2. **Take a payment** (0:25). On the phone, open Charge, type `4.50` and show the QR. Scan it on another
   device and swipe to pay. A first-time payer's passkey makes their account on the spot, and
   Swipe gives a new testnet account 5 test USDC. The phone flips to **PAID**, and the
   dashboard's tape prints the payment.
   Then charge again and pay as someone with naira: tap **Naira**, get an account number, tap
   "I've sent it". The naira is practice; the dollars that reach the business are a real testnet
   payment.
3. **Show the proof** (1:00). Open the payment in `/dashboard/payments`. Its timeline links to the
   transaction on the testnet explorer.
4. **Give an agent a key** (1:15). In Keys, add an agent key: $0.25 a day, ask the owner above $0.10.
   Copy its secret, then pay the bakery's price list from the terminal:
   `SWIPE_KEY=S... pnpm swipe pay http://localhost:8790/prices`. It pays $0.05 inside its limit.
   `/orders` costs $0.15, so the agent waits while the ask appears in Keys and the owner swipes
   to approve it. Add `--via mpp` to pay the same routes over MPP. Swipe to freeze the key, and the chain
   refuses its next payment. A key made on the live site pays these routes too: add
   `SWIPE_API_URL=https://justswipe.vercel.app`.
5. **Bill someone** (2:00). In Invoices, make an invoice with two lines and a due date. On its checkout,
   the person billed can make a 24-hour link so someone else pays it.
6. **Pay people** (2:20). In Payouts, paste or upload a CSV (`address,amount,note`), check the list,
   and swipe once on the phone. Each line comes back **Paid** or **Not paid**, as the
   payout-batch contract reports it.
7. **Move money out** (2:45). On the customer's phone, open My wallet and press Withdraw. Sending to
   someone on Swipe, or to any Stellar wallet, is live. Withdrawing to a bank or another network takes
   the dollars out of the account, but the far side is **a preview**: see the README.

Prefer a terminal? `SWIPE_API_KEY=sk_... pnpm swipe charge 4.50 --wait` takes the payment in step 2,
with the QR in the terminal.

## Against the judging criteria

- **Working product.** Steps 2 to 6 are real testnet transactions. `pnpm fresh-clone` clones the
  repo, runs `pnpm demo` with no keys and takes a payment.
- **Innovation.** Step 4: an agent spends a business's own money, and the chain, not Swipe's
  server, enforces its limit, its payees and the owner's approval. The refused payments in the
  README are transactions that failed on the chain.
- **Market fit.** Steps 1, 2, 5 and 6: a shop with a phone gets paid in dollars, bills a customer
  and pays its staff. Nobody needs XLM or a seed phrase. Reaching a real bank is still to come.
- **Code quality.** [docs/CONTRACTS.md](docs/CONTRACTS.md) walks through the three contracts, and
  [DECISIONS.md](DECISIONS.md) says why things are the way they are.

## What's real

The README's status table is the source of truth. In short:

- **Live on testnet:** passkey accounts, payments, the Charge screen, the dashboard, keys and
  approvals, x402 and MPP for agents, the MCP server, invoices with 24-hour links, batch payouts, and
  sending to people and Stellar wallets.
- **Half and half:** paying in naira, adding money from other coins, and withdrawing to a bank or
  another network. The dollar side is a real testnet payment; the bank or the other network is a
  stand-in.
- **Simulated:** the naira cash-out page, which uses a sandbox provider with a made-up rate.
- **Built, not yet proven end to end:** USDC sent from Base, Ethereum, Arc or Solana over Circle's CCTP
  arrives by itself and prints on the Today tape. The live run needs a funded Base Sepolia
  wallet.
- **Mainnet:** nothing is deployed there yet.

`pnpm verify:onchain` checks every contract and transaction hash in `DEPLOYMENTS.json` against
testnet: each recorded success must have succeeded on chain, and each recorded refusal must have
failed.

## The gates

| Command               | What it proves on testnet                                                            |
| --------------------- | ------------------------------------------------------------------------------------ |
| `pnpm check`          | lint, types, unit and API tests (offline)                                            |
| `pnpm demo:check`     | a running demo is healthy, and the CLI charges a first-time customer                 |
| `pnpm e2e:web`        | the whole web app in a real browser with virtual passkeys                            |
| `pnpm e2e:accept`     | payment intents, any-wallet payments, webhooks                                       |
| `pnpm e2e:control`    | key limits, approvals and freezes, each refusal a real failed transaction            |
| `pnpm e2e:agents`     | x402 both ways, and the MCP server                                                   |
| `pnpm e2e:mpp`        | MPP charges: an agent key and the stock `@stellar/mpp` client pay a Swipe route      |
| `pnpm e2e:move`       | invoice paid through a link, batch payout, replay refused, sandbox cash-out          |
| `pnpm e2e:cctp`       | burn on Base Sepolia, mint on Stellar (needs `CCTP_EVM_SECRET` with test funds)      |
| `pnpm verify:onchain` | every recorded hash and contract is on testnet                                       |
| `pnpm host:rehearse`  | the hosted API keeps its data through a power cut and a restart                      |
| `pnpm host:check`     | a live Swipe site takes a real testnet payment                                       |
| `pnpm fresh-clone`    | a fresh clone passes `pnpm check`, runs `pnpm demo` with no keys and takes a payment |
