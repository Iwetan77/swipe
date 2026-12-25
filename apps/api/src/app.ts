import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { ZodError } from 'zod'
import { requireBusiness } from './auth.js'
import type { Deps, Env } from './context.js'
import { ApiError, onError } from './errors.js'
import { businessRoutes } from './routes/businesses.js'
import { cashOutRoutes, dayaWebhookRoutes } from './routes/cash-outs.js'
import { cctpRoutes } from './routes/cctp.js'
import { checkoutRoutes } from './routes/checkout.js'
import { cryptoRoutes } from './routes/crypto.js'
import { intentRoutes } from './routes/intents.js'
import { invoiceRoutes, payLinkRoutes } from './routes/invoices.js'
import { keyRoutes } from './routes/keys.js'
import { linkRoutes, publicLinkRoutes } from './routes/links.js'
import { nairaRoutes, pickNaira } from './routes/naira.js'
import { payoutRoutes } from './routes/payouts.js'
import { productRoutes } from './routes/products.js'
import { refundRoutes } from './routes/refunds.js'
import { relayRoutes } from './routes/relay.js'
import { sendRoutes } from './routes/sends.js'
import { subscriptionRoutes } from './routes/subscriptions.js'
import { summaryRoutes } from './routes/summary.js'
import { pickTopups, topupRoutes } from './routes/topups.js'
import { pickWithdraw, withdrawalRoutes } from './routes/withdrawals.js'
import { type Facilitator, liveFacilitator, x402Routes } from './routes/x402.js'

/** Live listeners per business, for the dashboard's tape (Server-Sent Events). */
export type Listeners = Map<string, Set<(e: { type: string; data: unknown }) => void>>

export function createApp(
  deps: Deps,
  listeners: Listeners = new Map(),
  facilitator: () => Facilitator = liveFacilitator,
) {
  const app = new Hono<Env>()
  app.use(
    '*',
    cors({
      origin: (o) => o,
      allowHeaders: ['authorization', 'content-type', 'idempotency-key'],
      exposeHeaders: ['idempotent-replayed'],
    }),
  )
  // Nothing Swipe takes is near this size; the largest is a payout's CSV.
  app.use(
    '*',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: () => {
        throw new ApiError(413, 'too_large', 'That request is too large.')
      },
    }),
  )
  app.onError((err, c) => {
    if (err instanceof ZodError)
      return onError(
        new ApiError(
          400,
          'invalid_request',
          err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        ),
        c,
      )
    if (err instanceof SyntaxError)
      return onError(new ApiError(400, 'invalid_json', 'The body is not valid JSON.'), c)
    if (err instanceof RangeError)
      return onError(new ApiError(400, 'invalid_request', err.message), c)
    return onError(err, c)
  })

  app.get('/health', (c) => c.json({ ok: true, service: 'swipe-api', ...deps.health?.() }))
  app.route('/', businessRoutes(deps))
  app.route('/', productRoutes(deps))
  app.route('/', intentRoutes(deps))
  app.route('/', refundRoutes(deps))
  app.route('/', invoiceRoutes(deps))
  app.route('/', payLinkRoutes(deps))
  app.route('/', linkRoutes(deps))
  app.route('/', publicLinkRoutes(deps))
  app.route('/', subscriptionRoutes(deps))
  app.route('/', payoutRoutes(deps))
  app.route('/', cashOutRoutes(deps, deps.offramp))
  app.route('/', dayaWebhookRoutes(deps))
  const naira = deps.naira === undefined ? pickNaira(deps.now) : deps.naira
  app.route('/', nairaRoutes(deps, naira))
  const topups = deps.topups === undefined ? pickTopups(deps.now) : deps.topups
  app.route('/', topupRoutes(deps, topups, naira))
  app.route('/', cryptoRoutes(deps, topups))
  app.route('/', sendRoutes(deps))
  app.route(
    '/',
    withdrawalRoutes(deps, deps.withdraw === undefined ? pickWithdraw(deps.now) : deps.withdraw),
  )
  app.route('/', cctpRoutes(deps))
  app.route('/', summaryRoutes(deps))
  app.route('/', keyRoutes(deps))
  app.route('/', checkoutRoutes(deps, { naira: naira !== null, crypto: topups !== null }))
  app.route('/', relayRoutes(deps))
  app.route('/', x402Routes(deps, facilitator))

  /** Live events for one business: payments created and paid, as they happen. */
  app.get('/v1/events', requireBusiness(deps), (c) => {
    const id = c.get('business').id
    return streamSSE(c, async (stream) => {
      const send = (e: { type: string; data: unknown }) =>
        void stream.writeSSE({ event: e.type, data: JSON.stringify(e.data) })
      const set = listeners.get(id) ?? new Set()
      set.add(send)
      listeners.set(id, set)
      stream.onAbort(() => {
        set.delete(send)
      })
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'ping', data: '{}' })
        await stream.sleep(15_000)
      }
    })
  })

  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'No such route.' } }, 404))
  return app
}

export function publisher(listeners: Listeners) {
  return (businessId: string, event: { type: string; data: unknown }) => {
    for (const send of listeners.get(businessId) ?? []) send(event)
  }
}
