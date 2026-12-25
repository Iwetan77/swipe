/**
 * A shop that takes payments with Swipe without sending its customers away.
 *
 *   SWIPE_API_KEY=sk_... SWIPE_WEBHOOK_SECRET=whsec_... pnpm shop
 *
 * Both come from Swipe's Developers page. Then open http://localhost:4100.
 *
 * 1. The page asks this server for an order (POST /orders).
 * 2. This server sets the price, creates the payment and answers with its checkout address.
 * 3. The page opens it with swipe.js; the customer swipes.
 * 4. Swipe calls POST /webhooks/swipe here. Only that, or asking Swipe's API, marks it paid.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { type PaymentIntent, SIGNATURE_HEADER, Swipe, verifyWebhook } from '@swipe/sdk'
import { Hono } from 'hono'

const need = (name: string) => {
  const v = process.env[name]
  if (!v) {
    console.error(`shop: set ${name}. It's on Swipe's Developers page.`)
    process.exit(1)
  }
  return v
}
const SITE = process.env.SWIPE_URL ?? 'https://justswipe.vercel.app'
const PORT = Number(process.env.PORT ?? 4100)
const secret = need('SWIPE_WEBHOOK_SECRET')
const swipe = new Swipe({
  apiKey: need('SWIPE_API_KEY'),
  baseUrl: process.env.SWIPE_API_URL ?? SITE,
})

const PRODUCTS: Record<string, { name: string; price: string }> = {
  tote: { name: 'Canvas tote', price: '1.50' },
  mug: { name: 'Enamel mug', price: '2.25' },
  candle: { name: 'Beeswax candle', price: '3.00' },
  towel: { name: 'Tea towel', price: '1.25' },
}

/** The same green as the buttons in index.html. */
const LEAF = '#1f5a43'

/** A real shop keeps these in its database. */
const orders = new Map<string, { product: string; payment: string; paid: boolean }>()

/** Paid once, for the right money, however many times Swipe tells us. */
function markPaid(payment: PaymentIntent) {
  const order = orders.get(payment.metadata.order ?? '')
  if (order && order.payment === payment.id && payment.status === 'paid') order.paid = true
}

const app = new Hono()

const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
app.get('/', (c) => c.html(page.replaceAll('{{SWIPE}}', SITE)))

app.post('/orders', async (c) => {
  const { product } = await c.req.json<{ product: string }>()
  const item = PRODUCTS[product]
  if (!item) return c.json({ error: 'No such product.' }, 404)
  const id = randomUUID().slice(0, 8)
  const payment = await swipe.paymentIntents.create(
    {
      amount: item.price,
      description: item.name,
      // For a phone that can't open a window: checkout happens in the page and comes back here.
      success_url: `http://localhost:${PORT}/?order=${id}`,
      cancel_url: `http://localhost:${PORT}/`,
      metadata: { order: id },
      // Checkout in this shop's own green, so it doesn't feel like leaving.
      appearance: { color: LEAF, theme: 'light', radius: 10 },
    },
    { idempotencyKey: id },
  )
  orders.set(id, { product, payment: payment.id, paid: false })
  return c.json({ order: id, checkout_url: payment.checkout_url }, 201)
})

app.get('/orders/:id', async (c) => {
  const order = orders.get(c.req.param('id'))
  if (!order) return c.json({ error: 'No such order.' }, 404)
  // The webhook usually got here first. On a laptop Swipe can't reach this server, so ask.
  if (!order.paid) markPaid(await swipe.paymentIntents.retrieve(order.payment))
  return c.json({ product: PRODUCTS[order.product]?.name, paid: order.paid })
})

app.post('/webhooks/swipe', async (c) => {
  // The signature covers the exact bytes, so read the body as text before parsing it.
  const body = await c.req.text()
  try {
    const event = await verifyWebhook<PaymentIntent>(body, c.req.header(SIGNATURE_HEADER), secret)
    if (event.type === 'payment_intent.paid') {
      markPaid(event.data)
      console.log(`shop: order ${event.data.metadata.order} paid by webhook`)
    }
    return c.json({ ok: true })
  } catch {
    return c.json({ error: 'bad signature' }, 400)
  }
})

serve({ fetch: app.fetch, port: PORT }, () => console.log(`shop: http://localhost:${PORT}`))
