import { ChainRejected, contracts, payToAddress } from '@swipe/chain'
import { toBaseUnits } from '@swipe/sdk'
import { and, asc, desc, eq, inArray, lt, or } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import type { Business, Deps, Env } from '../context.js'
import {
  businesses,
  chainPayments,
  cryptoPayments,
  isUniqueViolation,
  nairaPayments,
  paymentIntents,
  products,
} from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId, newInvoiceId, sha256 } from '../ids.js'
import { type Appearance, intentJson } from '../serialize.js'
import { linkOf } from './links.js'

/** A page of the business's app: https, or plain http on the developer's own machine. */
const ReturnUrl = z
  .string()
  .max(1000)
  .refine((v) => {
    const u = URL.canParse(v) ? new URL(v) : null
    if (!u || u.username || u.password) return false
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    return u.protocol === 'https:' || (u.protocol === 'http:' && local)
  }, 'must be a full https:// address')

const Create = z
  .object({
    /** Items from the catalogue. The server prices them; the client never sends a price. */
    items: z
      .array(z.object({ product_id: z.string(), quantity: z.number().int().min(1).max(1000) }))
      .min(1)
      .max(50)
      .optional(),
    /** Or an amount typed by the business itself (the Charge screen). Decimal, e.g. "12.50". */
    amount: z.string().optional(),
    asset: z.enum(['USDC', 'EURC']).optional(),
    description: z.string().trim().max(200).optional(),
    /** Where checkout sends the customer once paid; `payment_intent=pi_...` is added to it. */
    success_url: ReturnUrl.optional(),
    /** Where "Go back" on checkout leads, for a customer who changes their mind. */
    cancel_url: ReturnUrl.optional(),
    /** Your own labels, like an order number. They come back in the API and in webhooks. */
    metadata: z
      .record(z.string().min(1).max(40), z.string().max(500))
      .refine((m) => Object.keys(m).length <= 20, 'at most 20 keys')
      .optional(),
    /** How checkout looks for this payment, to match the app it opens from. */
    appearance: z
      .strictObject({
        color: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i, 'must be a colour like #1d4ed8')
          .toLowerCase()
          .optional(),
        theme: z.enum(['light', 'dark']).optional(),
        radius: z.number().int().min(0).max(24).optional(),
      })
      .optional(),
  })
  .refine((b) => Boolean(b.items) !== Boolean(b.amount), 'send either items or amount, not both')

export const TOKENS = { USDC: () => contracts.usdc, EURC: () => contracts.eurc } as const

export function intentRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/payment_intents', requireBusiness(deps))
  app.use('/v1/payment_intents/*', requireBusiness(deps))

  /**
   * Create a payment intent. Requires an Idempotency-Key header: retrying with the same key and
   * body returns the same intent; the same key with a different body is refused. Once a payment has
   * expired unpaid its key opens a new one, so a shop can use its order number as the key.
   */
  app.post('/v1/payment_intents', async (c) => {
    const business = c.get('business')
    requireActive(business)
    const key = c.req.header('idempotency-key')?.trim()
    if (!key || key.length > 200)
      throw new ApiError(
        400,
        'idempotency_key_required',
        'Send an Idempotency-Key header (up to 200 characters).',
      )
    const body = Create.parse(await c.req.json())
    const requestHash = sha256(stableJson(body))

    const replay = await findOpenByKey(deps, business.id, key)
    if (replay) return replayOrConflict(c, replay, requestHash)

    const priced = await price(deps, business, body)
    const { row, created } = await openIntent(deps, business, {
      ...priced,
      description: body.description ?? null,
      key,
      requestHash,
      successUrl: body.success_url,
      cancelUrl: body.cancel_url,
      metadata: body.metadata,
      appearance: body.appearance,
    })
    if (!created) return replayOrConflict(c, row, requestHash)
    return c.json(intentJson(row), 201)
  })

  app.get('/v1/payment_intents', async (c) => {
    const status = c.req.query('status')
    const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, 200)
    // The last one of a page asks for the page after it.
    const before = c.req.query('before')
    const [from] = before
      ? await deps.db
          .select({ id: paymentIntents.id, at: paymentIntents.createdAt })
          .from(paymentIntents)
          .where(
            and(eq(paymentIntents.id, before), eq(paymentIntents.businessId, c.get('business').id)),
          )
      : []
    if (before && !from) throw new ApiError(404, 'not_found', 'No such payment intent.')
    const rows = await deps.db
      .select()
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.businessId, c.get('business').id),
          status ? eq(paymentIntents.status, status as 'paid') : undefined,
          from
            ? or(
                lt(paymentIntents.createdAt, from.at),
                and(eq(paymentIntents.createdAt, from.at), lt(paymentIntents.id, from.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(paymentIntents.createdAt), desc(paymentIntents.id))
      .limit(limit)
    return c.json({ data: rows.map(intentJson) })
  })

  app.get('/v1/payment_intents/:id', async (c) => {
    const [row] = await deps.db
      .select()
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.id, c.req.param('id')),
          eq(paymentIntents.businessId, c.get('business').id),
        ),
      )
    if (!row) throw new ApiError(404, 'not_found', 'No such payment intent.')
    // The naira side, when that is how the customer paid (or is paying).
    const [naira] = await deps.db
      .select()
      .from(nairaPayments)
      .where(
        and(
          eq(nairaPayments.intentId, row.id),
          inArray(nairaPayments.status, ['received', 'review', 'settling', 'settled', 'returning']),
        ),
      )
      .orderBy(desc(nairaPayments.updatedAt))
      .limit(1)
    // Or the coin.
    const [coin] = await deps.db
      .select()
      .from(cryptoPayments)
      .where(
        and(
          eq(cryptoPayments.intentId, row.id),
          inArray(cryptoPayments.status, ['arriving', 'settling', 'settled', 'returning']),
        ),
      )
      .orderBy(desc(cryptoPayments.updatedAt))
      .limit(1)
    return c.json({
      ...intentJson(row),
      crypto: coin
        ? {
            status: coin.status,
            live: coin.live,
            sent: coin.send,
            symbol: coin.symbol,
            chain: coin.chain,
          }
        : null,
      naira: naira
        ? { status: naira.status, live: naira.live, ngn: naira.ngn, rate: naira.rate }
        : null,
      link: await linkOf(deps, row.id),
    })
  })

  /** Cancel an open charge (see cancelIntent). */
  app.post('/v1/payment_intents/:id/cancel', async (c) => {
    const after = await cancelIntent(deps, c.get('business').id, c.req.param('id'))
    return c.json(intentJson(after))
  })

  /** Every on-chain payment seen for this intent and its outcome (settled, duplicate, wrong_amount…). */
  app.get('/v1/payment_intents/:id/payments', async (c) => {
    const [row] = await deps.db
      .select({ id: paymentIntents.id })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.id, c.req.param('id')),
          eq(paymentIntents.businessId, c.get('business').id),
        ),
      )
    if (!row) throw new ApiError(404, 'not_found', 'No such payment intent.')
    const rows = await deps.db
      .select()
      .from(chainPayments)
      .where(eq(chainPayments.intentId, row.id))
      .orderBy(asc(chainPayments.ledger))
    return c.json({
      data: rows.map((p) => ({
        event_id: p.eventId,
        kind: p.kind,
        tx_hash: p.txHash,
        ledger: p.ledger,
        from: p.from,
        amount_units: p.amount,
        /** What arrived, which is not always what was asked for. */
        asset: p.token === contracts.usdc ? 'USDC' : p.token === contracts.eurc ? 'EURC' : null,
        outcome: p.outcome,
      })),
    })
  })

  return app
}

export type IntentRow = typeof paymentIntents.$inferSelect

/**
 * Cancel an open payment. The registry invoice is cancelled first, so Swipe checkout can't pay
 * it afterwards; then the intent closes, but only if nothing settled it in the meantime.
 */
export async function cancelIntent(deps: Deps, businessId: string, id: string): Promise<IntentRow> {
  const [row] = await deps.db
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.id, id), eq(paymentIntents.businessId, businessId)))
  if (!row) throw new ApiError(404, 'not_found', 'No such payment intent.')
  if (row.status === 'canceled') return row
  if (row.status !== 'requires_payment')
    throw new ApiError(409, 'not_open', `This payment is ${row.status}; it can't be cancelled.`)

  if (row.onChain) {
    const [b] = await deps.db.select().from(businesses).where(eq(businesses.id, businessId))
    if (!b || b.invoicingRuleId === null)
      throw new ApiError(409, 'not_active', 'Add the invoicing key first.')
    try {
      await deps.chain.cancelInvoice(
        { account: b.account, ruleId: b.invoicingRuleId, secret: b.invoicingSecret },
        BigInt(row.invoiceId),
      )
    } catch (err) {
      if (!(err instanceof ChainRejected)) throw err
      const now = await deps.chain.readInvoice(b.account, BigInt(row.invoiceId)).catch(() => null)
      // Paid a moment ago; the watcher settles it.
      if (now?.status === 'Paid')
        throw new ApiError(
          409,
          'not_open',
          'This payment just went through; it can’t be cancelled.',
        )
      // An earlier cancel whose answer was lost has already done it.
      if (now?.status !== 'Cancelled')
        throw new ApiError(409, 'not_canceled', 'That didn’t cancel. It’s still open; try again.')
    }
  }

  await deps.db
    .update(paymentIntents)
    .set({ status: 'canceled' })
    .where(and(eq(paymentIntents.id, row.id), eq(paymentIntents.status, 'requires_payment')))
  const [after] = await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, row.id))
  if (!after) throw new ApiError(404, 'not_found', 'No such payment intent.')
  if (after.status !== 'canceled')
    throw new ApiError(409, 'not_open', `This payment is ${after.status}; it can't be cancelled.`)
  deps.publish(businessId, { type: 'payment_intent.canceled', data: intentJson(after) })
  return after
}

export async function findByKey(deps: Deps, businessId: string, key: string) {
  const [row] = await deps.db
    .select()
    .from(paymentIntents)
    .where(and(eq(paymentIntents.businessId, businessId), eq(paymentIntents.idempotencyKey, key)))
  return row
}

/** Longer than a payment sent in the last seconds takes to be seen. */
const SETTLED_MS = 3 * 60_000

/**
 * What a key has already opened. A payment that ran out unpaid gives its key up: a customer who
 * comes back to the same order an hour later gets a payment they can use, not the closed one.
 * It keeps the key while money for it may still be on the way.
 */
export async function findOpenByKey(deps: Deps, businessId: string, key: string) {
  const row = await findByKey(deps, businessId, key)
  if (!row || row.status === 'paid' || row.status === 'canceled') return row
  if (deps.now() < row.expiresAt + SETTLED_MS) return row
  const [naira] = await deps.db
    .select({ id: nairaPayments.id })
    .from(nairaPayments)
    .where(
      and(
        eq(nairaPayments.intentId, row.id),
        inArray(nairaPayments.status, ['received', 'review', 'settling']),
      ),
    )
  const [coin] = await deps.db
    .select({ id: cryptoPayments.id })
    .from(cryptoPayments)
    .where(
      and(
        eq(cryptoPayments.intentId, row.id),
        inArray(cryptoPayments.status, ['arriving', 'settling']),
      ),
    )
  if (naira || coin) return row
  await deps.db
    .update(paymentIntents)
    .set({ idempotencyKey: `${key}#${row.id}` })
    .where(and(eq(paymentIntents.id, row.id), inArray(paymentIntents.status, [row.status])))
  return findByKey(deps, businessId, key)
}

function replayOrConflict(
  c: { json: (b: unknown, s?: 200) => Response; header: (k: string, v: string) => void },
  row: IntentRow,
  requestHash: string,
) {
  if (row.requestHash !== requestHash)
    throw new ApiError(
      409,
      'idempotency_key_reused',
      'This Idempotency-Key was used with a different request.',
    )
  c.header('Idempotent-Replayed', 'true')
  return c.json(intentJson(row), 200)
}

/** Work out what to charge, from the catalogue or the business's own amount. */
async function price(deps: Deps, business: Business, body: z.infer<typeof Create>) {
  if (body.amount !== undefined) {
    let amount: bigint
    try {
      amount = toBaseUnits(body.amount)
    } catch {
      throw new ApiError(400, 'invalid_amount', 'amount must be a plain decimal like "12.50".')
    }
    if (amount <= 0n) throw new ApiError(400, 'invalid_amount', 'amount must be more than zero.')
    return { amount, asset: body.asset ?? ('USDC' as const), items: null }
  }
  const wanted = body.items ?? []
  const ids = [...new Set(wanted.map((i) => i.product_id))]
  const rows = await deps.db
    .select()
    .from(products)
    .where(and(eq(products.businessId, business.id), inArray(products.id, ids)))
  const byId = new Map(rows.map((r) => [r.id, r]))
  let amount = 0n
  let asset: 'USDC' | 'EURC' | undefined
  const items = wanted.map((w) => {
    const p = byId.get(w.product_id)
    if (!p)
      throw new ApiError(400, 'unknown_product', `No product ${w.product_id} in your catalogue.`)
    if (asset && p.asset !== asset)
      throw new ApiError(
        400,
        'mixed_assets',
        'All items in one payment must be in the same currency.',
      )
    asset = p.asset
    amount += BigInt(p.price) * BigInt(w.quantity)
    return { product_id: p.id, name: p.name, quantity: w.quantity, unit_price_units: p.price }
  })
  if (body.asset && body.asset !== asset)
    throw new ApiError(400, 'mixed_assets', `These products are priced in ${asset}.`)
  return { amount, asset: asset ?? ('USDC' as const), items }
}

/**
 * Open a payment: save it, put its invoice in the registry, and tell the dashboard. When the same
 * key has already opened one, that one comes back with `created: false`.
 */
export async function openIntent(
  deps: Deps,
  business: Business,
  p: {
    amount: bigint
    asset: 'USDC' | 'EURC'
    items: unknown[] | null
    description: string | null
    key: string
    requestHash: string
    successUrl?: string
    cancelUrl?: string
    metadata?: Record<string, string>
    appearance?: Appearance
    /** The subscription this is one payment of. Its key pays it, so it needs no invoice on-chain. */
    subscriptionId?: string
    /** When it closes, if not after the usual half hour. */
    expiresAt?: number
    /** Answer at once and put the invoice in the registry meanwhile; checkout waits for it. */
    quick?: boolean
  },
): Promise<{ row: IntentRow; created: boolean }> {
  const now = deps.now()
  const invoiceId = newInvoiceId()
  const row: IntentRow = {
    id: newId('pi'),
    businessId: business.id,
    invoiceId: invoiceId.toString(),
    asset: p.asset,
    token: TOKENS[p.asset](),
    amount: p.amount.toString(),
    description: p.description,
    items: p.items ? JSON.stringify(p.items) : null,
    payTo: payToAddress(business.account, invoiceId),
    status: 'requires_payment',
    onChain: false,
    idempotencyKey: p.key,
    requestHash: p.requestHash,
    createdAt: now,
    expiresAt: p.expiresAt ?? now + Number(process.env.INTENT_TTL_SECONDS ?? 1800) * 1000,
    paidAt: null,
    paidTx: null,
    paidLedger: null,
    payer: null,
    paidVia: null,
    successUrl: p.successUrl ?? null,
    cancelUrl: p.cancelUrl ?? null,
    metadata: p.metadata ? JSON.stringify(p.metadata) : null,
    appearance: p.appearance ? JSON.stringify(p.appearance) : null,
    settledBy: null,
    refunded: null,
    subscriptionId: p.subscriptionId ?? null,
  }
  try {
    await deps.db.insert(paymentIntents).values(row)
  } catch (err) {
    // Two requests with the same key raced; the loser answers like a retry.
    if (!isUniqueViolation(err)) throw err
    const winner = await findByKey(deps, business.id, p.key)
    if (winner) return { row: winner, created: false }
    throw err
  }

  if (p.subscriptionId) {
    deps.publish(business.id, { type: 'payment_intent.created', data: intentJson(row) })
    return { row, created: true }
  }

  // Put the invoice in the registry so Swipe checkout can pay it. If the chain is slow or
  // down, the intent still works for wallet payments, and checkout retries this step.
  const registering = registerOnChain(deps, business, row).catch((err: Error) => {
    console.warn(`invoice ${row.id} not yet in the registry: ${err.message}`)
    return false
  })
  const opened = { ...row, onChain: p.quick ? false : await registering }
  deps.publish(business.id, { type: 'payment_intent.created', data: intentJson(opened) })
  return { row: opened, created: true }
}

/** Invoices on their way into the registry, so a checkout opened meanwhile waits for the same one. */
const registering = new Map<string, Promise<boolean>>()

/** Create the registry invoice for an intent and mark it on-chain. */
export function registerOnChain(deps: Deps, business: Business, row: IntentRow): Promise<boolean> {
  if (row.onChain) return Promise.resolve(true)
  const already = registering.get(row.id)
  if (already) return already
  const mine = register(deps, business, row).finally(() => registering.delete(row.id))
  registering.set(row.id, mine)
  return mine
}

async function register(deps: Deps, business: Business, row: IntentRow): Promise<boolean> {
  if (business.invoicingRuleId === null) return false
  const id = BigInt(row.invoiceId)
  const amount = BigInt(row.amount)
  try {
    await deps.chain.createInvoice(
      {
        account: business.account,
        ruleId: business.invoicingRuleId,
        secret: business.invoicingSecret,
      },
      { id, token: row.token, amount, expiresAt: BigInt(Math.floor(row.expiresAt / 1000)) },
    )
  } catch (err) {
    if (!(err instanceof ChainRejected)) throw err
    // An earlier try may have landed though its answer was lost. The same invoice is the one.
    const there = await deps.chain.readInvoice(business.account, id).catch(() => null)
    if (there?.token !== row.token || there.amount !== amount) throw err
  }
  await deps.db.update(paymentIntents).set({ onChain: true }).where(eq(paymentIntents.id, row.id))
  return true
}

/** JSON with sorted keys, so the same request always hashes the same. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(v)
}
