# Take payments in your own app or website

Your customer presses **Pay** on your site. Swipe's checkout opens in a small window over it, they
swipe, the window closes, and your page carries on. The money lands in your Swipe account.

There is a working shop in [`examples/shop`](../examples/shop): one server file and one page.
`pnpm demo` opens it at http://localhost:4100, ready to buy from.

## No code

Make a **payment link** in the dashboard and put it behind any button. Add `data-swipe` and the
script to open it over your page instead of leaving it:

```html
<script src="https://justswipe.vercel.app/swipe.js" async></script>
<a href="https://justswipe.vercel.app/l/logo-design-k3v9xm" data-swipe>Pay now</a>
```

## With your own prices and orders

**1. Get a key.** Open [Developers](https://justswipe.vercel.app/developers) and press **Make a key**. Keep it on your server. It
takes payments; it can't move your money, and it can't make or end other keys.

**2. Create the payment on your server.** The price must come from you, never from the page.

```ts
import { Swipe } from '@swipe/sdk'

const swipe = new Swipe({
  apiKey: process.env.SWIPE_API_KEY,
  baseUrl: 'https://justswipe.vercel.app',
})

app.post('/checkout', async (c) => {
  const payment = await swipe.paymentIntents.create(
    {
      amount: '12.50',
      description: 'Two meat pies',
      success_url: 'https://yoursite.com/thanks',
      cancel_url: 'https://yoursite.com/cart',
      metadata: { order: order.id },
    },
    { idempotencyKey: order.id }, // asked twice, one order is still one payment
  )
  return c.json({ checkout_url: payment.checkout_url })
})
```

Use your order number as the key. Asked again, Swipe gives back the same payment; if that one ran out
unpaid (after 30 minutes), it opens a new one. A key that is still open can't be used for a different
price: cancel the payment first, or use a new key.

`@swipe/sdk` isn't on npm yet: use it from this repository, or call `POST /v1/payment_intents`
yourself with `Authorization: Bearer <key>` and an `Idempotency-Key` header.

**3. Open it from a click.**

```js
button.onclick = async () => {
  const { status } = await Swipe.open(async () => {
    const res = await fetch('/checkout', { method: 'POST' })
    return (await res.json()).checkout_url
  })
  if (status === 'paid') location.href = '/thanks'
}
```

Pass the function, not its result: a browser only allows a new window while the click is being
handled, so Swipe opens it first and then waits for your server.

**4. Mark the order paid from the webhook.** Set the address on the same Developers page.

```ts
import { SIGNATURE_HEADER, verifyWebhook } from '@swipe/sdk'

app.post('/webhooks/swipe', async (c) => {
  const event = await verifyWebhook(
    await c.req.text(), // the raw body: the signature covers its exact bytes
    c.req.header(SIGNATURE_HEADER),
    process.env.SWIPE_WEBHOOK_SECRET,
  )
  if (event.type === 'payment_intent.paid') await markPaid(event.data.metadata.order)
  return c.json({ ok: true })
})
```

Swipe keeps trying for about 17 hours until your server answers with a 2xx, so the same event can
arrive twice: marking an order paid must be safe to repeat. Working on a laptop Swipe can't reach?
Ask instead: `await swipe.paymentIntents.retrieve(id)`.

## Giving money back

Your customers' money is in your own account, so nothing but your passkey can send it back. Your
app asks, and you approve with a swipe:

```ts
await swipe.refunds.create(
  { payment_intent: id, amount: '2.50', reason: 'One mug was broken' }, // leave out amount for all of it
  { idempotencyKey: `refund-${order.id}` },
)
```

It waits on your Payments page. When you swipe, the money goes back to the account that paid and
your webhook hears `refund.sent`. If the customer paid in naira or another coin, dollars can't go
straight back, so Swipe asks you for their address first. An app's key can never send a refund or
choose where one goes.

## What to rely on

| It says "paid"                                         | Trust it?                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| The signed webhook                                     | Yes                                                                                                        |
| `swipe.paymentIntents.retrieve(id)` from your server   | Yes                                                                                                        |
| `Swipe.open` in the page, or arriving at `success_url` | No. Anyone can run code in their own browser or type an address. Use it to decide what to show, then check |

## However they pay

You set a price in dollars and get dollars. Your customer chooses how: their Swipe account, a Stellar
wallet, naira or any of the usual coins. There is nothing to switch on. `retrieve(id)` says what they
sent, in `naira` or `crypto`, when they paid that way. [The README](../README.md#status) says which
parts are live.

## In your own look

Checkout should feel like the app your customer was already in, so you say how it looks when you
create the payment. Nothing has to be set up in Swipe.

```ts
await swipe.paymentIntents.create(
  {
    amount: '12.50',
    appearance: { color: '#1d4ed8', theme: 'light', radius: 12 },
  },
  { idempotencyKey: order.id },
)
```

| Field    | What it does                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------- |
| `color`  | The top of the page and its buttons, as `#rrggbb`. Words on it are ink or paper, whichever reads better |
| `theme`  | `light` or `dark`. Left out, it follows what the customer uses on Swipe                                 |
| `radius` | Corners in pixels, from 0 (square) to 24. Left out, 12                                                  |

The small box over your page while the window is open wears it too. The page always says who is
being paid and how much, and ends with a small "Powered by Swipe".

A payment you open with `swipe.js`, or give an `appearance`, `success_url` or `cancel_url`, gets this
plain page. Charges a business makes in Swipe itself, and its payment links and invoices, open as
Swipe's own ticket.

## Why a window and not a frame

- The customer's Swipe account is a passkey, and a passkey belongs to one address. Browsers block
  or wall off that storage inside another site's frame, so a returning customer would look new.
- In a window they see Swipe's real address before they use their fingerprint or face.

If the browser allows no window (some in-app browsers don't), the page goes to checkout itself and
comes back to `success_url` with `payment_intent` added. If your site sends a
`Cross-Origin-Opener-Policy` header, use `same-origin-allow-popups`, or the two windows can't talk.
