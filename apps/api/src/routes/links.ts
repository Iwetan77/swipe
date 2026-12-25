import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import { clientIp } from '../client-ip.js'
import { config } from '../config.js'
import type { Deps, Env } from '../context.js'
import { businesses, isUniqueViolation, linkPayments, links, paymentIntents } from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId, newSlug, sha256 } from '../ids.js'
import { rateLimit } from '../relay.js'
import { checkoutNetwork, intentJson } from '../serialize.js'
import { findOpenByKey, openIntent, stableJson } from './intents.js'

const Create = z.object({
  /** What it's for, as the customer reads it: "Logo design". */
  title: z.string().trim().min(1).max(80),
  note: z.string().trim().max(300).optional(),
  /** Decimal, e.g. "350". Leave it out and the customer types the amount. */
  amount: z.string().trim().optional(),
  asset: z.enum(['USDC', 'EURC']).default('USDC'),
  /** Ask the customer who they are, so the business can tell its payments apart. */
  ask_name: z.boolean().default(true),
  /** Take it again every day, week or month from whoever agrees. Leave it out for once. */
  every: z.enum(['day', 'week', 'month']).optional(),
})
const Change = z.object({ active: z.boolean() })
const Pay = z.object({
  amount: z.string().trim().optional(),
  name: z.string().trim().max(60).optional(),
})

type LinkRow = typeof links.$inferSelect

/** The least and most a customer can type on a link with no price: a cent, and a million. */
const LEAST = 100_000n
const MOST = 10_000_000_000_000n

const units = (amount: string) => {
  try {
    return toBaseUnits(amount)
  } catch {
    throw new ApiError(400, 'invalid_amount', 'amount must be a plain decimal like "12.50".')
  }
}

const idempotencyKey = (header: string | undefined) => {
  const key = header?.trim()
  if (!key || key.length > 200)
    throw new ApiError(
      400,
      'idempotency_key_required',
      'Send an Idempotency-Key header (up to 200 characters).',
    )
  return key
}

/** What the customer sees of a link, and what the business sees of it too. */
const linkBasics = (l: LinkRow) => ({
  title: l.title,
  note: l.note,
  amount: l.amount === null ? null : fromBaseUnits(BigInt(l.amount)),
  asset: l.asset,
  ask_name: l.askName,
  every: l.every,
  active: l.active,
})

function linkJson(l: LinkRow, paid: { amount: string }[]) {
  const total = paid.reduce((sum, p) => sum + BigInt(p.amount), 0n)
  return {
    id: l.id,
    object: 'payment_link' as const,
    ...linkBasics(l),
    url: `${config.webUrl}/l/${l.slug}${checkoutNetwork}`,
    paid_count: paid.length,
    paid_amount: fromBaseUnits(total),
    paid_amount_units: total.toString(),
    created_at: new Date(l.createdAt).toISOString(),
  }
}

/** Every payment that went through, for one link or all of a business's, newest first. */
const paidThrough = (deps: Deps, businessId: string, linkId?: string) =>
  deps.db
    .select({ linkId: linkPayments.linkId, name: linkPayments.payerName, intent: paymentIntents })
    .from(linkPayments)
    .innerJoin(paymentIntents, eq(paymentIntents.id, linkPayments.intentId))
    .where(
      and(
        eq(paymentIntents.businessId, businessId),
        eq(paymentIntents.status, 'paid'),
        linkId ? eq(linkPayments.linkId, linkId) : undefined,
      ),
    )
    .orderBy(desc(paymentIntents.paidAt))

/** The link a payment came through and the name its payer gave, for the payment's own page. */
export async function linkOf(deps: Deps, intentId: string) {
  const [row] = await deps.db
    .select({ id: links.id, title: links.title, payer_name: linkPayments.payerName })
    .from(linkPayments)
    .innerJoin(links, eq(links.id, linkPayments.linkId))
    .where(eq(linkPayments.intentId, intentId))
  return row ?? null
}

/** The business's payment links. */
export function linkRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/links', requireBusiness(deps))
  app.use('/v1/links/*', requireBusiness(deps))

  const own = async (businessId: string, id: string) => {
    const [row] = await deps.db
      .select()
      .from(links)
      .where(and(eq(links.id, id), eq(links.businessId, businessId)))
    if (!row) throw new ApiError(404, 'not_found', 'No such payment link.')
    return row
  }

  app.post('/v1/links', async (c) => {
    const business = c.get('business')
    requireActive(business)
    const key = idempotencyKey(c.req.header('idempotency-key'))
    const body = Create.parse(await c.req.json())
    const amount = body.amount === undefined ? null : units(body.amount)
    if (amount !== null && amount <= 0n)
      throw new ApiError(400, 'invalid_amount', 'amount must be more than zero.')
    if (body.every && amount === null)
      throw new ApiError(400, 'amount_required', 'A payment that repeats needs a set price.')
    const row: LinkRow = {
      id: newId('link'),
      businessId: business.id,
      slug: newSlug(body.title),
      title: body.title,
      note: body.note || null,
      amount: amount?.toString() ?? null,
      asset: body.asset,
      askName: body.ask_name,
      every: body.every ?? null,
      active: true,
      idempotencyKey: key,
      createdAt: deps.now(),
    }
    try {
      await deps.db.insert(links).values(row)
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      const [made] = await deps.db
        .select()
        .from(links)
        .where(and(eq(links.businessId, business.id), eq(links.idempotencyKey, key)))
      if (!made) throw err
      if (stableJson(linkBasics({ ...made, active: true })) !== stableJson(linkBasics(row)))
        throw new ApiError(
          409,
          'idempotency_key_reused',
          'This Idempotency-Key was used with a different request.',
        )
      c.header('Idempotent-Replayed', 'true')
      return c.json(linkJson(made, []), 200)
    }
    return c.json(linkJson(row, []), 201)
  })

  app.get('/v1/links', async (c) => {
    const id = c.get('business').id
    const [rows, paid] = await Promise.all([
      deps.db.select().from(links).where(eq(links.businessId, id)).orderBy(desc(links.createdAt)),
      paidThrough(deps, id),
    ])
    const by = Map.groupBy(paid, (p) => p.linkId)
    return c.json({
      data: rows.map((l) =>
        linkJson(
          l,
          (by.get(l.id) ?? []).map((p) => p.intent),
        ),
      ),
    })
  })

  app.get('/v1/links/:id', async (c) => {
    const row = await own(c.get('business').id, c.req.param('id'))
    const paid = await paidThrough(deps, row.businessId, row.id)
    return c.json({
      ...linkJson(
        row,
        paid.map((p) => p.intent),
      ),
      payments: paid.slice(0, 200).map((p) => {
        const pi = intentJson(p.intent)
        return { id: pi.id, payer_name: p.name, amount: pi.amount, paid_at: pi.paid_at }
      }),
    })
  })

  /** Turn a link off, or on again. Payments already opened through it stay payable. */
  app.patch('/v1/links/:id', async (c) => {
    const row = await own(c.get('business').id, c.req.param('id'))
    const { active } = Change.parse(await c.req.json())
    await deps.db.update(links).set({ active }).where(eq(links.id, row.id))
    const paid = await paidThrough(deps, row.businessId, row.id)
    return c.json(
      linkJson(
        { ...row, active },
        paid.map((p) => p.intent),
      ),
    )
  })

  return app
}

/** The link's own page. Public: anyone who has the address can see it and pay. */
export function publicLinkRoutes(deps: Deps) {
  const app = new Hono()
  // Each payment opened writes an invoice on-chain at Swipe's cost, so one visitor gets so many.
  const limit = rateLimit(30, 60 * 60_000, deps.now)

  const open = async (slug: string) => {
    const [row] = await deps.db
      .select()
      .from(links)
      .innerJoin(businesses, eq(businesses.id, links.businessId))
      .where(eq(links.slug, slug))
    if (!row) throw new ApiError(404, 'not_found', 'This link does not exist.')
    return { link: row.links, business: row.businesses }
  }

  app.get('/v1/l/:slug', async (c) => {
    const { link, business } = await open(c.req.param('slug'))
    return c.json({
      object: 'payment_link' as const,
      ...linkBasics(link),
      business: { name: business.name },
    })
  })

  /** Start paying: opens one payment for this customer and says where its checkout is. */
  app.post('/v1/l/:slug/pay', async (c) => {
    const { link, business } = await open(c.req.param('slug'))
    const key = `${link.id}:${idempotencyKey(c.req.header('idempotency-key'))}`
    const body = Pay.parse(await c.req.json())
    const requestHash = sha256(stableJson(body))
    const answer = (id: string) => ({ checkout: id })

    const replay = await findOpenByKey(deps, business.id, key)
    if (replay) {
      if (replay.requestHash !== requestHash)
        throw new ApiError(
          409,
          'idempotency_key_reused',
          'This Idempotency-Key was used with a different request.',
        )
      return c.json(answer(replay.id), 200)
    }

    if (!link.active)
      throw new ApiError(409, 'link_off', `${business.name} isn’t taking payments here any more.`)
    if (link.askName && !body.name)
      throw new ApiError(400, 'name_required', 'Add your name, so they know who paid.')
    let amount: bigint
    if (link.amount !== null) {
      // The price is the business's. A page that sends another one is out of date or tampered with.
      amount = BigInt(link.amount)
      if (body.amount !== undefined && units(body.amount) !== amount)
        throw new ApiError(
          400,
          'wrong_amount',
          'The price of this has changed. Open the link again.',
        )
    } else {
      amount = units(body.amount ?? '0')
      if (amount < LEAST) throw new ApiError(400, 'invalid_amount', 'Type how much to pay.')
      if (amount > MOST)
        throw new ApiError(400, 'invalid_amount', 'That is too much for one payment.')
    }
    if (link.every)
      throw new ApiError(409, 'subscribe', 'This is paid regularly. Open the link to start.')
    limit(clientIp(c))

    const { row, created } = await openIntent(deps, business, {
      amount,
      asset: link.asset,
      items: null,
      description: body.name ? `${link.title} · ${body.name}` : link.title,
      key,
      requestHash,
      quick: true,
    })
    if (created)
      await deps.db
        .insert(linkPayments)
        .values({ intentId: row.id, linkId: link.id, payerName: body.name || null })
    return c.json(answer(row.id), created ? 201 : 200)
  })

  return app
}
