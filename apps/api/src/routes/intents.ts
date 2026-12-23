import { ChainRejected, contracts, payToAddress } from '@swipe/chain'
import { toBaseUnits } from '@swipe/sdk'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import type { Business, Deps, Env } from '../context.js'
import {
  businesses,
  chainPayments,
  isUniqueViolation,
  nairaPayments,
  paymentIntents,
  products,
} from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId, newInvoiceId, sha256 } from '../ids.js'
import { intentJson } from '../serialize.js'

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
  })
  .refine((b) => Boolean(b.items) !== Boolean(b.amount), 'send either items or amount, not both')

export const TOKENS = { USDC: () => contracts.usdc, EURC: () => contracts.eurc } as const

export function intentRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/payment_intents', requireBusiness(deps))
  app.use('/v1/payment_intents/*', requireBusiness(deps))

  /**
   * Create a payment intent. Requires an Idempotency-Key header: retrying with the same key and
   * body returns the same intent; the same key with a different body is refused.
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

    const replay = await findByKey(deps, business.id, key)
    if (replay) return replayOrConflict(c, replay, requestHash)

    const priced = await price(deps, business, body)
    const now = deps.now()
    const invoiceId = newInvoiceId()
    const expiresAt = now + Number(process.env.INTENT_TTL_SECONDS ?? 1800) * 1000
    const row = {
      id: newId('pi'),
      businessId: business.id,
      invoiceId: invoiceId.toString(),
      asset: priced.asset,
      token: TOKENS[priced.asset](),
      amount: priced.amount.toString(),
      description: body.description ?? null,
      items: priced.items ? JSON.stringify(priced.items) : null,
      payTo: payToAddress(business.account, invoiceId),
      status: 'requires_payment' as const,
      onChain: false,
      idempotencyKey: key,
      requestHash,
      createdAt: now,
      expiresAt,
      paidAt: null,
      paidTx: null,
      paidLedger: null,
      payer: null,
      paidVia: null,
    }
    try {
      await deps.db.insert(paymentIntents).values(row)
    } catch (err) {
      // Two requests with the same key raced; the loser answers like a retry.
      if (!isUniqueViolation(err)) throw err
      const winner = await findByKey(deps, business.id, key)
      if (winner) return replayOrConflict(c, winner, requestHash)
      throw err
    }

    // Put the invoice in the registry so Swipe checkout can pay it. If the chain is slow or
    // down, the intent still works for wallet payments, and checkout retries this step.
    const onChain = await registerOnChain(deps, business, row).catch((err: Error) => {
      console.warn(`invoice ${row.id} not yet in the registry: ${err.message}`)
      return false
    })
    const created = { ...row, onChain }
    deps.publish(business.id, { type: 'payment_intent.created', data: intentJson(created) })
    return c.json(intentJson(created), 201)
  })

  app.get('/v1/payment_intents', async (c) => {
    const status = c.req.query('status')
    const limit = Math.min(Number(c.req.query('limit') ?? 50) || 50, 200)
    const rows = await deps.db
      .select()
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.businessId, c.get('business').id),
          status ? eq(paymentIntents.status, status as 'paid') : undefined,
        ),
      )
      .orderBy(desc(paymentIntents.createdAt))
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
    return c.json({
      ...intentJson(row),
      naira: naira
        ? { status: naira.status, live: naira.live, ngn: naira.ngn, rate: naira.rate }
        : null,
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
      // NotOpen: the invoice was paid (or closed) on-chain a moment ago; the watcher settles it.
      if (err instanceof ChainRejected)
        throw new ApiError(
          409,
          'not_open',
          'This payment just went through; it can’t be cancelled.',
        )
      throw err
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

/** Create the registry invoice for an intent and mark it on-chain. */
export async function registerOnChain(
  deps: Deps,
  business: Business,
  row: IntentRow,
): Promise<boolean> {
  if (row.onChain) return true
  if (business.invoicingRuleId === null) return false
  await deps.chain.createInvoice(
    {
      account: business.account,
      ruleId: business.invoicingRuleId,
      secret: business.invoicingSecret,
    },
    {
      id: BigInt(row.invoiceId),
      token: row.token,
      amount: BigInt(row.amount),
      expiresAt: BigInt(Math.floor(row.expiresAt / 1000)),
    },
  )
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
