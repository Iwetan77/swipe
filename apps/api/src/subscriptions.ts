import { ChainRejected, type Every, SUBSCRIPTION_LEDGERS, Unconfirmed } from '@swipe/chain'
import { and, eq, inArray, lte, ne } from 'drizzle-orm'
import { config } from './config.js'
import type { Deps } from './context.js'
import {
  businesses,
  linkPayments,
  paymentIntents,
  subscriptions,
  webhookDeliveries,
} from './db/schema.js'
import { newId } from './ids.js'
import { openIntent } from './routes/intents.js'
import { subscriptionJson } from './serialize.js'

/*
 * Subscriptions. The customer agrees once, with their passkey: their own account gets a rule that
 * lets one key pay one business, at most the price, once a period. Swipe holds that key and uses
 * it when a payment is due. The chain refuses anything more, whatever Swipe's server does, so a
 * payment can't be taken twice, and removing the rule ends it without asking anybody.
 */

export type SubscriptionRow = typeof subscriptions.$inferSelect

const DAY_MS = 86_400_000
/** How long the customer has to put money in before it ends by itself. */
export const GRACE_MS = 7 * DAY_MS
/** Seen on the chain well within this, or it is asked again. */
const SEEN_MS = 2 * 60_000

/** The chain's wait between two payments, in ledgers of about five seconds. */
export const periodLedgers = (every: Every) =>
  config.subscriptionSeconds
    ? Math.max(1, Math.floor((config.subscriptionSeconds / 5) * 0.8))
    : SUBSCRIPTION_LEDGERS[every]

/**
 * When payment number `cycle` is due. Counted from the start each time, so one begun on the 31st
 * is due on the 28th of February and again on the 31st of March.
 */
export function dueAt(anchor: number, every: Every, cycle: number): number {
  if (config.subscriptionSeconds) return anchor + cycle * config.subscriptionSeconds * 1000
  if (every !== 'month') return anchor + cycle * (every === 'week' ? 7 : 1) * DAY_MS
  const from = new Date(anchor)
  const month = from.getUTCMonth() + cycle
  const last = new Date(Date.UTC(from.getUTCFullYear(), month + 1, 0)).getUTCDate()
  return new Date(anchor).setUTCFullYear(
    from.getUTCFullYear(),
    month,
    Math.min(from.getUTCDate(), last),
  )
}

export const findSubscription = async (deps: Deps, id: string) =>
  (await deps.db.select().from(subscriptions).where(eq(subscriptions.id, id)))[0]

async function change(deps: Deps, row: SubscriptionRow, to: Partial<SubscriptionRow>) {
  const [now] = await deps.db
    .update(subscriptions)
    .set(to)
    // One that has ended stays ended, whatever was going on when it did.
    .where(and(eq(subscriptions.id, row.id), eq(subscriptions.status, row.status)))
    .returning()
  return now ?? (await findSubscription(deps, row.id)) ?? row
}

/** Tell the business: its open pages now, and its server by webhook. */
async function tell(deps: Deps, row: SubscriptionRow, type: string, about = row.id) {
  const now = deps.now()
  await deps.db
    .insert(webhookDeliveries)
    .values({
      id: newId('evt'),
      businessId: row.businessId,
      intentId: about,
      type,
      payload: JSON.stringify({ created: Math.floor(now / 1000) }),
      attempts: 0,
      nextAttemptAt: now,
    })
    .onConflictDoNothing()
  deps.publish(row.businessId, { type, data: subscriptionJson(row) })
}

/** The customer has said yes on the chain: it begins, with its first payment due now. */
export async function beginSubscription(deps: Deps, row: SubscriptionRow, ruleId: number) {
  const now = deps.now()
  const begun = await change(deps, row, {
    status: 'active',
    ruleId,
    anchor: now,
    dueAt: now,
    nextTryAt: now,
  })
  await tell(deps, begun, 'subscription.started')
  return begun
}

/** It is over. A payment that was open for it closes too, unless it has already gone. */
export async function endSubscription(
  deps: Deps,
  row: SubscriptionRow,
  by: NonNullable<SubscriptionRow['endedBy']>,
) {
  if (row.status === 'ended') return row
  // Swipe forgets the key along with it, so there is nothing left here that could pay.
  const [ended] = await deps.db
    .update(subscriptions)
    .set({ status: 'ended', endedBy: by, endedAt: deps.now(), secret: '' })
    .where(and(eq(subscriptions.id, row.id), ne(subscriptions.status, 'ended')))
    .returning()
  if (!ended) return (await findSubscription(deps, row.id)) ?? row
  if (row.intentId && !row.sentAt)
    await deps.db
      .update(paymentIntents)
      .set({ status: 'canceled' })
      .where(
        and(eq(paymentIntents.id, row.intentId), eq(paymentIntents.status, 'requires_payment')),
      )
  if (row.status !== 'pending') await tell(deps, ended, 'subscription.ended')
  return ended
}

/** Subscriptions being looked after right now, so a visit and the worker don't both pay. */
const tending = new Map<string, Promise<SubscriptionRow>>()

/** Do whatever this subscription needs now: pay what is due, or note that it was paid. */
export function tendSubscription(deps: Deps, id: string): Promise<SubscriptionRow | undefined> {
  const already = tending.get(id)
  if (already) return already
  const mine = findSubscription(deps, id).then((row) => (row ? tend(deps, row) : row))
  tending.set(id, mine as Promise<SubscriptionRow>)
  return mine.finally(() => tending.delete(id))
}

async function tend(deps: Deps, row: SubscriptionRow): Promise<SubscriptionRow> {
  const now = deps.now()
  if (row.ruleId === null || !['active', 'past_due'].includes(row.status) || row.dueAt > now)
    return row

  const [payment] = row.intentId
    ? await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, row.intentId))
    : []
  // Paid, or let off by the business, which cancelled this one charge: on to the next.
  if (payment?.status === 'paid' || payment?.status === 'canceled')
    return next(deps, row, payment.status === 'paid')

  if (row.nextTryAt > now) return row
  if (row.sentAt && now - row.sentAt < SEEN_MS) {
    deps.poke()
    return row
  }
  if (now - row.dueAt > GRACE_MS) return endSubscription(deps, row, 'unpaid')

  const [business] = await deps.db
    .select()
    .from(businesses)
    .where(eq(businesses.id, row.businessId))
  if (!business) return row

  let open = payment
  if (!open) {
    // Swipe was away for a while: this period is taken, not every one that went by.
    let cycle = row.cycle
    while (dueAt(row.anchor, row.every, cycle + 1) <= now) cycle++
    if (cycle !== row.cycle)
      row = await change(deps, row, { cycle, dueAt: dueAt(row.anchor, row.every, cycle) })
    if (row.status === 'ended') return row
    const made = await openIntent(deps, business, {
      amount: BigInt(row.amount),
      asset: row.asset,
      items: null,
      description: row.payerName ? `${row.title} · ${row.payerName}` : row.title,
      key: `${row.id}:${row.cycle}`,
      requestHash: row.id,
      subscriptionId: row.id,
      // Open for longer than Swipe keeps trying, so a payment that lands late still counts.
      expiresAt: row.dueAt + GRACE_MS + DAY_MS,
    })
    open = made.row
    if (made.created)
      await deps.db
        .insert(linkPayments)
        .values({ intentId: open.id, linkId: row.linkId, payerName: row.payerName })
    row = await change(deps, row, { intentId: open.id })
    if (row.status === 'ended') return row
  }

  // Written down before it goes: after a crash it waits to be seen, and is not sent blindly.
  row = await change(deps, row, { sentAt: now })
  if (row.status === 'ended' || row.ruleId === null) return row
  try {
    await deps.chain.payWithKey({
      account: row.account,
      ruleId: row.ruleId,
      secret: row.secret,
      token: row.token,
      to: open.payTo,
      amount: BigInt(row.amount),
    })
    deps.poke()
    return change(deps, row, { problem: null })
  } catch (err) {
    // It may still land; the watcher sees it if it does.
    if (err instanceof Unconfirmed) return row
    if (!(err instanceof ChainRejected)) {
      console.warn(`subscription ${row.id}: not sent: ${(err as Error).message}`)
      return change(deps, row, { sentAt: null, nextTryAt: now + 60_000 })
    }
    return refused(deps, row, err.message)
  }
}

/** The chain said no. Find out what that means for the customer. */
async function refused(deps: Deps, row: SubscriptionRow, why: string) {
  const now = deps.now()
  // This period's payment has already gone, so there is nothing to take until the next.
  if (/over the limit/.test(why))
    return change(deps, row, {
      sentAt: null,
      nextTryAt: now + (config.subscriptionSeconds ? 5_000 : 30 * 60_000),
    })
  const rule = await deps.chain.readKeyRule(row.account, row.ruleId ?? -1).catch(() => undefined)
  if (rule === null) return endSubscription(deps, { ...row, sentAt: null }, 'customer')
  const problem = /balance/i.test(why)
    ? 'There wasn’t enough money in their account.'
    : /frozen/.test(why)
      ? 'They have paused it on their account.'
      : 'Their account refused the payment.'
  const late = await change(deps, row, {
    status: 'past_due',
    problem,
    sentAt: null,
    nextTryAt: now + (config.subscriptionSeconds ? 10_000 : 6 * 3_600_000),
  })
  if (late.status === 'past_due')
    await tell(deps, late, 'subscription.past_due', `${row.id}:${row.cycle}`)
  return late
}

/** This period is dealt with. Ones missed meanwhile are let go, not collected afterwards. */
async function next(deps: Deps, row: SubscriptionRow, paid: boolean) {
  let cycle = row.cycle + 1
  while (dueAt(row.anchor, row.every, cycle) <= deps.now()) cycle++
  const due = dueAt(row.anchor, row.every, cycle)
  return change(deps, row, {
    status: 'active',
    cycle,
    paidCount: row.paidCount + (paid ? 1 : 0),
    dueAt: due,
    nextTryAt: due,
    sentAt: null,
    intentId: null,
    problem: null,
  })
}

/** Looks after every subscription with something due. */
export function startSubscriptionWorker(deps: Deps, intervalMs = 5_000) {
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try {
      const due = await deps.db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(
            inArray(subscriptions.status, ['active', 'past_due']),
            lte(subscriptions.dueAt, deps.now()),
          ),
        )
        .limit(200)
      // A few at a time: Swipe's helpers send four payments at once.
      for (let i = 0; i < due.length; i += 4)
        await Promise.all(
          due.slice(i, i + 4).map(({ id }) =>
            tendSubscription(deps, id).catch((err: Error) => {
              console.warn(`subscription ${id}: ${err.message}`)
            }),
          ),
        )
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), intervalMs)
  return { tick, stop: () => clearInterval(timer) }
}
