import { payToAddress } from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import { clientIp } from '../client-ip.js'
import { config } from '../config.js'
import type { Business, Deps, Env } from '../context.js'
import { businesses, invoices, isUniqueViolation, payLinks, paymentIntents } from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId, newInvoiceId, newPayLinkId, sha256 } from '../ids.js'
import { rateLimit } from '../relay.js'
import { checkoutNetwork, intentJson } from '../serialize.js'
import {
  cancelIntent,
  findByKey,
  type IntentRow,
  registerOnChain,
  stableJson,
  TOKENS,
} from './intents.js'

const DAY = 86_400_000
/** A someone-else-pays link opens the checkout for this long. */
export const PAY_LINK_TTL = DAY
/** An invoice stays payable this long after its due date; late payment is still payment. */
const PAYABLE_AFTER_DUE = 30 * DAY

const Line = z.object({
  description: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(10_000),
  /** Price of one, as a decimal string: "12.50". */
  unit_amount: z.string().trim(),
})

const Create = z.object({
  customer: z.object({
    name: z.string().trim().min(1).max(80),
    email: z.string().trim().email().max(200).optional(),
  }),
  lines: z.array(Line).min(1).max(50),
  asset: z.enum(['USDC', 'EURC']).default('USDC'),
  /** The last day to pay, YYYY-MM-DD (end of that day, UTC). */
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'due_date must look like 2027-01-31'),
  memo: z.string().trim().max(500).optional(),
})

const NewLink = z.object({
  from_name: z.string().trim().min(1).max(60),
  note: z.string().trim().max(200).optional(),
})

type InvoiceRow = typeof invoices.$inferSelect
type LinkRow = typeof payLinks.$inferSelect
type StoredLine = { description: string; quantity: number; unit_amount_units: string }

/** INV-0042 */
export const invoiceNumber = (n: number) => `INV-${String(n).padStart(4, '0')}`

/** What an invoice is doing now: open, overdue, paid, canceled or expired. */
export function invoiceStatus(now: number, inv: InvoiceRow, intent: IntentRow) {
  if (intent.status === 'requires_payment') {
    if (now > intent.expiresAt) return 'expired' as const
    return now > inv.dueAt ? ('overdue' as const) : ('open' as const)
  }
  if (intent.status === 'paid') return 'paid' as const
  return intent.status === 'canceled' ? ('canceled' as const) : ('expired' as const)
}

export function linkStatus(now: number, link: LinkRow, intent: IntentRow) {
  if (intent.status === 'paid') return 'paid' as const
  if (intent.status !== 'requires_payment' || now > intent.expiresAt) return 'closed' as const
  return now > link.expiresAt ? ('expired' as const) : ('active' as const)
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

export const payLinkUrl = (id: string) => `${config.webUrl}/p/${id}${checkoutNetwork}`

function invoiceJson(now: number, inv: InvoiceRow, intent: IntentRow, links?: LinkRow[]) {
  const lines = (JSON.parse(inv.lines) as StoredLine[]).map((l) => {
    const total = BigInt(l.unit_amount_units) * BigInt(l.quantity)
    return {
      description: l.description,
      quantity: l.quantity,
      unit_amount: fromBaseUnits(BigInt(l.unit_amount_units)),
      unit_amount_units: l.unit_amount_units,
      amount: fromBaseUnits(total),
      amount_units: total.toString(),
    }
  })
  const pi = intentJson(intent)
  return {
    id: inv.id,
    object: 'invoice' as const,
    number: invoiceNumber(inv.number),
    status: invoiceStatus(now, inv, intent),
    customer: { name: inv.customerName, email: inv.customerEmail },
    lines,
    amount: pi.amount,
    amount_units: pi.amount_units,
    asset: pi.asset,
    memo: inv.memo,
    due_date: new Date(inv.dueAt).toISOString().slice(0, 10),
    due_at: iso(inv.dueAt),
    created_at: iso(inv.createdAt),
    payable_until: pi.expires_at,
    paid_at: pi.paid_at,
    paid_tx: pi.paid_tx,
    payer: pi.payer,
    payment_intent: pi.id,
    checkout_url: pi.checkout_url,
    ...(links
      ? {
          pay_links: links.map((l) => ({
            id: l.id,
            from_name: l.fromName,
            note: l.note,
            status: linkStatus(now, l, intent),
            created_at: iso(l.createdAt),
            expires_at: iso(l.expiresAt),
          })),
        }
      : {}),
  }
}

/** The invoice behind a payment intent, as the public checkout shows it (no email). */
export async function publicInvoice(deps: Deps, intent: IntentRow) {
  const [inv] = await deps.db.select().from(invoices).where(eq(invoices.intentId, intent.id))
  if (!inv) return null
  const j = invoiceJson(deps.now(), inv, intent)
  return {
    number: j.number,
    status: j.status,
    customer_name: j.customer.name,
    lines: j.lines,
    memo: j.memo,
    due_date: j.due_date,
  }
}

export function invoiceRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/invoices', requireBusiness(deps))
  app.use('/v1/invoices/*', requireBusiness(deps))

  /**
   * Send an invoice. Needs an Idempotency-Key, like a payment intent. The total is worked out
   * here from the lines, in base units; the invoice is payable until 30 days after it's due.
   */
  app.post('/v1/invoices', async (c) => {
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
    // Invoices share the intent table's keys; a prefix keeps them apart from charges.
    const intentKey = `invoice:${key}`

    const replay = await findByKey(deps, business.id, intentKey)
    if (replay) {
      if (replay.requestHash !== requestHash)
        throw new ApiError(
          409,
          'idempotency_key_reused',
          'This Idempotency-Key was used with a different request.',
        )
      const [inv] = await deps.db.select().from(invoices).where(eq(invoices.intentId, replay.id))
      if (!inv) throw new ApiError(409, 'in_progress', 'This invoice is still being made.')
      c.header('Idempotent-Replayed', 'true')
      return c.json(invoiceJson(deps.now(), inv, replay), 200)
    }

    const lines: StoredLine[] = body.lines.map((l) => {
      let unit: bigint
      try {
        unit = toBaseUnits(l.unit_amount)
      } catch {
        throw new ApiError(400, 'invalid_amount', `"${l.unit_amount}" is not an amount like 12.50.`)
      }
      if (unit <= 0n)
        throw new ApiError(400, 'invalid_amount', 'Every line needs a price above zero.')
      return {
        description: l.description,
        quantity: l.quantity,
        unit_amount_units: unit.toString(),
      }
    })
    const total = lines.reduce(
      (sum, l) => sum + BigInt(l.unit_amount_units) * BigInt(l.quantity),
      0n,
    )

    const now = deps.now()
    const dueAt = Date.parse(`${body.due_date}T23:59:59.999Z`)
    // 31 February parses, as a day in March.
    if (Number.isNaN(dueAt) || new Date(dueAt).toISOString().slice(0, 10) !== body.due_date)
      throw new ApiError(400, 'invalid_due_date', 'That due date is not a real day.')
    if (dueAt < now) throw new ApiError(400, 'invalid_due_date', 'The due date has already passed.')
    if (dueAt > now + 366 * DAY)
      throw new ApiError(400, 'invalid_due_date', 'Pick a due date within a year.')

    const invoiceId = newInvoiceId()
    const intent: IntentRow = {
      id: newId('pi'),
      businessId: business.id,
      invoiceId: invoiceId.toString(),
      asset: body.asset,
      token: TOKENS[body.asset](),
      amount: total.toString(),
      description: null,
      items: null,
      payTo: payToAddress(business.account, invoiceId),
      status: 'requires_payment',
      onChain: false,
      idempotencyKey: intentKey,
      requestHash,
      createdAt: now,
      expiresAt: dueAt + PAYABLE_AFTER_DUE,
      paidAt: null,
      paidTx: null,
      paidLedger: null,
      payer: null,
      paidVia: null,
      successUrl: null,
      cancelUrl: null,
      metadata: null,
      appearance: null,
      settledBy: null,
      refunded: null,
      subscriptionId: null,
    }
    try {
      await deps.db.insert(paymentIntents).values(intent)
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      throw new ApiError(
        409,
        'in_progress',
        'This invoice is already being made; retry in a moment.',
      )
    }

    // Numbers count up per business. Two invoices made at the same instant race for the next
    // number; the unique index makes the loser take the one after.
    let inv: InvoiceRow | undefined
    for (let attempt = 0; !inv && attempt < 5; attempt++) {
      const [last] = await deps.db
        .select({ number: invoices.number })
        .from(invoices)
        .where(eq(invoices.businessId, business.id))
        .orderBy(desc(invoices.number))
        .limit(1)
      const row: InvoiceRow = {
        id: newId('inv'),
        businessId: business.id,
        intentId: intent.id,
        number: (last?.number ?? 0) + 1,
        customerName: body.customer.name,
        customerEmail: body.customer.email ?? null,
        lines: JSON.stringify(lines),
        memo: body.memo ?? null,
        dueAt,
        createdAt: now,
      }
      try {
        await deps.db.insert(invoices).values(row)
        inv = row
      } catch (err) {
        if (!isUniqueViolation(err)) throw err
      }
    }
    if (!inv) throw new ApiError(503, 'busy', 'Could not number this invoice; try again.')
    await deps.db
      .update(paymentIntents)
      .set({ description: `${invoiceNumber(inv.number)} · ${inv.customerName}` })
      .where(eq(paymentIntents.id, intent.id))
    intent.description = `${invoiceNumber(inv.number)} · ${inv.customerName}`

    // Into the registry, so Swipe checkout can pay it; wallet payments work either way.
    const onChain = await registerOnChain(deps, business, intent).catch((err: Error) => {
      console.warn(`invoice ${inv.id} not yet in the registry: ${err.message}`)
      return false
    })
    const created = { ...intent, onChain }
    deps.publish(business.id, { type: 'payment_intent.created', data: intentJson(created) })
    return c.json(invoiceJson(now, inv, created, []), 201)
  })

  /** Every invoice, newest first; `?status=open|overdue|paid|canceled|expired` narrows it. */
  app.get('/v1/invoices', async (c) => {
    const business = c.get('business')
    const want = c.req.query('status')
    const rows = await deps.db
      .select()
      .from(invoices)
      .where(eq(invoices.businessId, business.id))
      .orderBy(desc(invoices.number))
      .limit(500)
    const intents = rows.length
      ? await deps.db
          .select()
          .from(paymentIntents)
          .where(
            inArray(
              paymentIntents.id,
              rows.map((r) => r.intentId),
            ),
          )
      : []
    const byId = new Map(intents.map((i) => [i.id, i]))
    const now = deps.now()
    const data = rows.flatMap((r) => {
      const intent = byId.get(r.intentId)
      return intent ? [invoiceJson(now, r, intent)] : []
    })
    return c.json({ data: want ? data.filter((d) => d.status === want) : data })
  })

  app.get('/v1/invoices/:id', async (c) => {
    const { inv, intent } = await own(deps, c.get('business'), c.req.param('id'))
    const links = await deps.db
      .select()
      .from(payLinks)
      .where(eq(payLinks.intentId, intent.id))
      .orderBy(desc(payLinks.createdAt))
    return c.json(invoiceJson(deps.now(), inv, intent, links))
  })

  /** Cancel an unpaid invoice: closed on the chain first, so it can't be paid afterwards. */
  app.post('/v1/invoices/:id/cancel', async (c) => {
    const business = c.get('business')
    const { inv } = await own(deps, business, c.req.param('id'))
    const intent = await cancelIntent(deps, business.id, inv.intentId)
    return c.json(invoiceJson(deps.now(), inv, intent, []))
  })

  return app
}

async function own(deps: Deps, business: Business, id: string) {
  const [inv] = await deps.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.businessId, business.id)))
  if (!inv) throw new ApiError(404, 'not_found', 'No such invoice.')
  const [intent] = await deps.db
    .select()
    .from(paymentIntents)
    .where(eq(paymentIntents.id, inv.intentId))
  if (!intent) throw new ApiError(404, 'not_found', 'No such invoice.')
  return { inv, intent }
}

/**
 * Someone-else-pays links. Public, like checkout: the person billed asks someone to pay for
 * them, and that person's link opens the checkout with their name on it for 24 hours. After
 * that the link stops opening; the payment itself stays payable through its own checkout link.
 */
export function payLinkRoutes(deps: Deps) {
  const app = new Hono()
  const limit = rateLimit(20, 60 * 60_000, deps.now)

  app.post('/v1/checkout/:id/pay_links', async (c) => {
    limit(clientIp(c))
    const body = NewLink.parse(await c.req.json())
    const [intent] = await deps.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, c.req.param('id')))
    if (!intent) throw new ApiError(404, 'not_found', 'No such payment.')
    const now = deps.now()
    if (intent.status !== 'requires_payment' || now > intent.expiresAt)
      throw new ApiError(409, 'not_payable', 'This payment is closed; there is nothing to pay.')
    const live = (
      await deps.db.select().from(payLinks).where(eq(payLinks.intentId, intent.id))
    ).filter((l) => l.expiresAt > now)
    if (live.length >= 10)
      throw new ApiError(429, 'too_many_links', 'This payment already has 10 live links.')

    const link: LinkRow = {
      id: newPayLinkId(),
      intentId: intent.id,
      businessId: intent.businessId,
      fromName: body.from_name,
      note: body.note ?? null,
      createdAt: now,
      // 24 hours, or less if the payment itself closes sooner (a charge lasts 30 minutes).
      expiresAt: Math.min(now + PAY_LINK_TTL, intent.expiresAt),
    }
    await deps.db.insert(payLinks).values(link)
    return c.json(
      {
        id: link.id,
        object: 'pay_link' as const,
        url: payLinkUrl(link.id),
        from_name: link.fromName,
        note: link.note,
        status: 'active' as const,
        expires_at: iso(link.expiresAt),
      },
      201,
    )
  })

  /** What a someone-else-pays link opens: who asked, and the payment while the link is live. */
  app.get('/v1/pay_links/:id', async (c) => {
    const [link] = await deps.db
      .select()
      .from(payLinks)
      .where(eq(payLinks.id, c.req.param('id')))
    if (!link) throw new ApiError(404, 'not_found', 'This link does not exist.')
    const [intent] = await deps.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, link.intentId))
    const [business] = await deps.db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, link.businessId))
    if (!intent || !business) throw new ApiError(404, 'not_found', 'This link does not exist.')
    const status = linkStatus(deps.now(), link, intent)
    return c.json({
      id: link.id,
      object: 'pay_link' as const,
      status,
      from_name: link.fromName,
      note: link.note,
      business: { name: business.name },
      amount: fromBaseUnits(BigInt(intent.amount)),
      asset: intent.asset,
      expires_at: iso(link.expiresAt),
      // The payment opens only through a live link (or to show it was paid).
      checkout: status === 'active' || status === 'paid' ? intent.id : null,
    })
  })

  return app
}
