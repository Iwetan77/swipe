import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { contracts, type SpendRules, smartAccounts, subscriptionRules } from '@swipe/chain'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness } from '../auth.js'
import { clientIp } from '../client-ip.js'
import type { Deps, Env } from '../context.js'
import { businesses, links, subscriptions } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import { rateLimit } from '../relay.js'
import { subscriptionJson } from '../serialize.js'
import {
  beginSubscription,
  endSubscription,
  findSubscription,
  periodLedgers,
  type SubscriptionRow,
  tendSubscription,
} from '../subscriptions.js'

const account = z
  .string()
  .refine((a) => StrKey.isValidContract(a), 'must be a Swipe account (C...)')
const Subscribe = z.object({ account, name: z.string().trim().max(60).optional() })
const Start = z.object({ rule_id: z.number().int().nonnegative() })

const same = (a: SpendRules, b: SpendRules) =>
  a.limit === b.limit &&
  a.periodLedgers === b.periodLedgers &&
  a.maxPayment === b.maxPayment &&
  a.approvalOver === b.approvalOver &&
  a.payees.length === b.payees.length &&
  a.payees.every((p, i) => p === b.payees[i])

export function subscriptionRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/subscriptions', requireBusiness(deps))
  app.use('/v1/subscriptions/*', requireBusiness(deps))
  const limit = rateLimit(30, 60 * 60_000, deps.now)

  /* The business's side. */

  app.get('/v1/subscriptions', async (c) => {
    const link = c.req.query('link')
    const rows = await deps.db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.businessId, c.get('business').id),
          // One the customer never agreed to is not a subscription yet.
          inArray(subscriptions.status, ['active', 'past_due', 'ended']),
          link ? eq(subscriptions.linkId, link) : undefined,
        ),
      )
      .orderBy(desc(subscriptions.createdAt))
      .limit(500)
    return c.json({ object: 'list', data: rows.map(subscriptionJson) })
  })

  const own = async (businessId: string, id: string) => {
    const row = await findSubscription(deps, id)
    if (!row || row.businessId !== businessId || row.status === 'pending')
      throw new ApiError(404, 'not_found', 'No such subscription.')
    return row
  }

  app.get('/v1/subscriptions/:id', async (c) =>
    c.json(subscriptionJson(await own(c.get('business').id, c.req.param('id')))),
  )

  /** Stop charging this customer. */
  app.post('/v1/subscriptions/:id/cancel', async (c) => {
    const row = await own(c.get('business').id, c.req.param('id'))
    return c.json(subscriptionJson(await endSubscription(deps, row, 'business')))
  })

  /* The customer's side. They have no login here: the chain says what they agreed to. */

  /** What the customer sees: no name, since anyone with the account's address can ask. */
  const theirs = (s: SubscriptionRow, business: { name: string }, link: { slug: string }) => {
    const { customer: _, ...rest } = subscriptionJson(s)
    return {
      ...rest,
      business: { name: business.name },
      /** The end of the link's address, where they can stop it. */
      slug: link.slug,
      rule_id: s.ruleId,
      /** The payment being taken now, if one is. */
      checkout: s.intentId,
    }
  }

  const open = async (id: string) => {
    const [found] = await deps.db
      .select({ sub: subscriptions, business: businesses, link: links })
      .from(subscriptions)
      .innerJoin(businesses, eq(businesses.id, subscriptions.businessId))
      .innerJoin(links, eq(links.id, subscriptions.linkId))
      .where(eq(subscriptions.id, id))
    if (!found) throw new ApiError(404, 'not_found', 'No such subscription.')
    return found
  }

  const rulesOf = (s: SubscriptionRow, payee: string) =>
    subscriptionRules({ amount: BigInt(s.amount), payee, periodLedgers: s.periodLedgers })

  /** Ask to subscribe: makes the key that their account is about to allow. Nothing moves yet. */
  app.post('/v1/l/:slug/subscribe', async (c) => {
    const [found] = await deps.db
      .select({ link: links, business: businesses })
      .from(links)
      .innerJoin(businesses, eq(businesses.id, links.businessId))
      .where(eq(links.slug, c.req.param('slug')))
    if (!found) throw new ApiError(404, 'not_found', 'This link does not exist.')
    const { link, business } = found
    if (!link.every || link.amount === null)
      throw new ApiError(409, 'not_repeating', 'This link is paid once.')
    const body = Subscribe.parse(await c.req.json())
    if (!link.active)
      throw new ApiError(409, 'link_off', `${business.name} isn’t taking payments here any more.`)
    if (link.askName && !body.name)
      throw new ApiError(400, 'name_required', 'Add your name, so they know who paid.')
    if (body.account === business.account)
      throw new ApiError(400, 'own_link', 'This is your own business.')

    const mine = await deps.db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.linkId, link.id), eq(subscriptions.account, body.account)))
    const going = mine.find((s) => s.status === 'active' || s.status === 'past_due')
    if (going) throw new ApiError(409, 'already_subscribed', 'You already pay for this.')

    const answer = (s: SubscriptionRow) => {
      const rules = rulesOf(s, business.account)
      return {
        id: s.id,
        public_key: s.publicKey,
        token: s.token,
        /** Exactly what the customer's passkey must allow, in base units and ledgers. */
        rules: {
          limit_units: rules.limit.toString(),
          period_ledgers: rules.periodLedgers,
          max_payment_units: rules.maxPayment.toString(),
          approval_over_units: rules.approvalOver.toString(),
          payees: rules.payees,
        },
      }
    }
    // Asked before and not finished: the same one, so a second try can't leave two.
    const waiting = mine.find((s) => s.status === 'pending')
    if (waiting) {
      if (body.name && body.name !== waiting.payerName)
        await deps.db
          .update(subscriptions)
          .set({ payerName: body.name })
          .where(eq(subscriptions.id, waiting.id))
      return c.json(answer(waiting))
    }

    limit(clientIp(c))
    if ((await deps.chain.contractWasm(body.account)) !== smartAccounts.accountWasmHash)
      throw new ApiError(400, 'not_a_swipe_account', 'Only a Swipe account can subscribe.')
    const key = Keypair.random()
    const now = deps.now()
    const [row] = await deps.db
      .insert(subscriptions)
      .values({
        id: newId('sub'),
        linkId: link.id,
        businessId: business.id,
        account: body.account,
        payerName: body.name || null,
        title: link.title,
        amount: link.amount,
        asset: link.asset,
        token: link.asset === 'USDC' ? contracts.usdc : contracts.eurc,
        every: link.every,
        periodLedgers: periodLedgers(link.every),
        publicKey: key.publicKey(),
        secret: key.secret(),
        status: 'pending',
        anchor: now,
        cycle: 0,
        dueAt: now,
        nextTryAt: now,
        createdAt: now,
      })
      .returning()
    if (!row) throw new Error('subscription was not saved')
    return c.json(answer(row), 201)
  })

  app.get('/v1/subscribe/:id', async (c) => {
    const { sub, business, link } = await open(c.req.param('id'))
    return c.json(theirs(sub, business, link))
  })

  /** They approved it with their passkey. Check what their account really allows, then begin. */
  app.post('/v1/subscribe/:id/start', async (c) => {
    const { sub, business, link } = await open(c.req.param('id'))
    const { rule_id } = Start.parse(await c.req.json())
    if (sub.status !== 'pending') return c.json(theirs(sub, business, link))
    const [rule, state] = await Promise.all([
      deps.chain.readKeyRule(sub.account, rule_id),
      deps.chain.readSpendKey(sub.account, rule_id),
    ])
    if (
      !rule?.keys.includes(sub.publicKey) ||
      rule.contract !== sub.token ||
      !rule.hasSpendPolicy ||
      !state ||
      !same(state.rules, rulesOf(sub, business.account))
    )
      throw new ApiError(422, 'not_agreed', 'Your account hasn’t agreed to this yet. Try again.')
    await beginSubscription(deps, sub, rule_id)
    // The first payment goes now, while they are looking.
    const now = await tendSubscription(deps, sub.id)
    return c.json(theirs(now ?? sub, business, link))
  })

  /** They added money: take what is due now, not at the next try hours away. */
  app.post('/v1/subscribe/:id/retry', async (c) => {
    const { sub, business, link } = await open(c.req.param('id'))
    if (sub.status !== 'past_due') return c.json(theirs(sub, business, link))
    limit(clientIp(c))
    await deps.db
      .update(subscriptions)
      .set({ nextTryAt: deps.now() })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.status, 'past_due')))
    return c.json(theirs((await tendSubscription(deps, sub.id)) ?? sub, business, link))
  })

  /** They took the permission back. The chain is asked, so nobody else can say so for them. */
  app.post('/v1/subscribe/:id/ended', async (c) => {
    const { sub, business, link } = await open(c.req.param('id'))
    if (sub.status === 'ended') return c.json(theirs(sub, business, link))
    if (sub.ruleId !== null && (await deps.chain.readKeyRule(sub.account, sub.ruleId)) !== null)
      throw new ApiError(409, 'still_agreed', 'Your account still allows this. Try again.')
    if (sub.status === 'pending') return c.json(theirs(sub, business, link))
    return c.json(theirs(await endSubscription(deps, sub, 'customer'), business, link))
  })

  /** What an account pays for regularly. The rules are on the chain for anyone to read already. */
  app.get('/v1/accounts/:account/subscriptions', async (c) => {
    const rows = await deps.db
      .select({ sub: subscriptions, business: businesses, link: links })
      .from(subscriptions)
      .innerJoin(businesses, eq(businesses.id, subscriptions.businessId))
      .innerJoin(links, eq(links.id, subscriptions.linkId))
      .where(
        and(
          eq(subscriptions.account, c.req.param('account')),
          inArray(subscriptions.status, ['active', 'past_due']),
        ),
      )
      .orderBy(desc(subscriptions.createdAt))
    return c.json({ object: 'list', data: rows.map((r) => theirs(r.sub, r.business, r.link)) })
  })

  return app
}
