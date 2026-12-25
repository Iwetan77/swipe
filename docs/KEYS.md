# Keys and agent payments

A business account is a smart account on Stellar. The owner's passkey can do anything with it.
Keys let other people and programs spend from it, inside limits the chain enforces.

## Keys

There are three kinds, made in the dashboard (**Keys**, `/dashboard/keys`) or with the API
(`POST /v1/keys`):

| Kind  | For                                     | Typical rules                                 |
| ----- | --------------------------------------- | --------------------------------------------- |
| Staff | someone at the counter or on deliveries | $50 a day, ask above $20                      |
| Agent | an AI agent paying APIs and suppliers   | $10 a day, never more than $5, ask above $2   |
| Card  | a spending card with a hard cap         | $100 a week, never more than $25, an end date |

Each key is an Ed25519 key pair. Swipe makes it and shows its secret once; it keeps only the
public half. On the account, a key is a context rule that:

- covers one token (USDC or EURC): the key can call that token's `transfer` and nothing else;
- has the key as its only signer;
- ends at a ledger, if the key has an end date;
- runs Swipe's **spend policy** (`contracts/spend-policy`), which holds the key's rules.

The owner adds the rule with one passkey approval. Swipe then reads it back from the chain and
checks it matches what was asked for before it marks the key active.

### What the chain enforces

Every payment a key signs goes through the account's auth check, which runs the spend policy.
The policy refuses, in this order, when:

1. every key on the account is frozen;
2. this key is frozen;
3. the payment is larger than the key's per-payment cap (even if approved);
4. the payee isn't on the key's allowlist (unless the owner approved this payment);
5. the payment is above the key's approval threshold and the owner hasn't approved it;
6. the payment would take the key past its limit for this day, week or month (unless approved).

An approval is for one payment: this payee, this amount, used once, within a day. An approved
payment still counts towards the limit. A key whose end date has passed stops counting, and the
account refuses its payments itself.

`pnpm e2e:control` shows each of these on testnet with real failed transactions; the hashes are
in `DEPLOYMENTS.json`.

### What the owner does

- **Swipe to approve**: a key holder asks (`POST /v1/key_requests`, signed by the key), the ask
  appears on the Keys page live, and the owner swipes. That writes the approval on-chain with
  the passkey; Swipe pays the fee.
- **Swipe to freeze**: on a key's page. The key's next payment fails on-chain.
- **Freeze every key**: one switch on the Keys page, for a lost phone or a leak.
- **Remove**: takes the rule off the account; the secret never works again.

## Agents: paying a Swipe link

An agent pays the same links a person does: a checkout an app opened, an invoice, a payment link,
or one somebody sent on. The business that made the link does nothing new, and its order, invoice
or webhook says paid as it always does.

Paste this into an AI app's MCP settings, with an agent key's secret from the Keys page:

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

It needs Node 22.13 or later and nothing else. `swipe.tgz` is this repository's own CLI and MCP
server in one file, packed when the site is built (`apps/web/scripts/agent.mjs`). In a terminal:

```bash
SWIPE_KEY=S... SWIPE_API_URL=https://justswipe.vercel.app \
  npx -y https://justswipe.vercel.app/swipe.tgz pay https://justswipe.vercel.app/pay/pi_...
```

- The key pays the exact price from its business's account, to the address with that charge's
  number inside. The spend policy checks it on-chain like any other payment by the key.
- Above the key's approval amount it asks the owner and waits.
- A charge that is paid or closed is refused before anything is sent.
- `--max` caps what it may cost. `--amount` is for a payment link that lets the payer choose, and
  `--name` says who is paying.
- Each visit to a payment link is a new charge, as it is for people. If the connection drops
  midway, the error names the charge to look at before paying again.

`pnpm e2e:agent-links` runs it on testnet with the packed program: a checkout, a payment link, an
invoice the owner approves, and a refusal past the daily limit.

## Agents: x402

### Paying: `swipe pay`

```bash
SWIPE_KEY=S... SWIPE_API_URL=http://localhost:8787 pnpm swipe pay https://api.example.com/report
```

1. The CLI looks the key up (`GET /v1/key_info/<public key>`): which account, which rule.
2. It requests the URL. On `402 Payment Required` it reads the price.
3. It asks the chain whether the key may pay that (a signed simulation, which runs the policy).
   - Above the approval threshold: it asks the owner and waits for the swipe.
   - Refused for any other reason: it stops and says why ("over the limit for this period").
4. It pays with x402: the business account's authorization for a USDC transfer, signed with the
   key through the key's rule. The money comes from the business account; the key holds none.
5. It prints the response and the transaction.

`--max 0.50` refuses anything that costs more, whatever the endpoint asks.

### Charging: `swipe.protect`

```ts
import { Swipe } from '@swipe/sdk'
import { Hono } from 'hono'

const swipe = new Swipe({ apiKey: process.env.SWIPE_API_KEY, baseUrl: 'http://localhost:8787' })
const app = new Hono()
app.use('/report', swipe.protect('GET /report', '$0.05'))
app.get('/report', (c) => c.json({ rice: '1.20' }))
```

A request without payment gets a 402 with the price. A paid request is settled before the
handler runs; the money lands in the business's own account. A price can also be
`{ amount: '0.05', asset: 'EURC' }`.

### The facilitator

Swipe's API is an x402 facilitator (`/x402/facilitator/supported`, `/verify`, `/settle`). It
checks the signed payment by simulating it, then submits it and pays the network fee from
Swipe's sponsor account. It does this only for payments to a Swipe business's account, in USDC
or EURC, on Swipe's network.

`pnpm e2e:agents` runs both sides on testnet: a merchant protects two routes, an agent key from
another business pays one, asks for and gets approval for the dearer one, and is refused once
it reaches its daily limit.

## MPP

`swipe.protect` also charges over MPP (the Machine Payments Protocol, mpp.dev): the `stellar`
method's `charge` intent, in sponsored pull mode. An unpaid request gets both an x402 offer and
a `WWW-Authenticate: Payment` challenge; a request that sends `Accept-Payment: stellar/charge`
gets the MPP challenge alone. The challenge asks for the signed transaction (`transaction`
credentials only) and says Swipe pays the fee (`feePayer: true`). It lapses after two minutes.

A payer signs the token transfer's authorization on a transaction with a placeholder source. The
merchant's middleware hands it to `POST /v1/mpp/settle`, which puts it through the same checks
as x402 (one `transfer` of the exact amount, token and payee; the payer's authorization and any
spend policy run on-chain in the simulation) and submits it from Swipe's sponsor account. The
transaction hash comes back in the `Payment-Receipt` header.

`swipe pay` (and the MCP tool `swipe_pay`) pays MPP challenges with a key, after the same
on-chain rule check as x402. It prefers x402 when a route offers both; `--via mpp` (or
`via: "mpp"`) picks MPP.

The stock `@stellar/mpp` server checks a payer's signature off-chain and refuses contract
accounts, so Swipe keys (smart accounts) can't pay MPP servers built on it. They pay MPP routes
that settle through Swipe.

`pnpm e2e:mpp` runs it on testnet: an agent key pays over MPP, is refused past its daily limit,
and a plain wallet pays the same route with the stock `@stellar/mpp` client, unmodified.

## Security

Testnet only. The smart-account kit and OpenZeppelin's account contracts are not independently
audited, and neither is Swipe's spend policy. Keep value small. A key's secret is as good as
its limits: if one leaks, freeze it.
