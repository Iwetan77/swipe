import { SIGNATURE_HEADER, signWebhook } from '@swipe/sdk'
import { and, asc, eq, isNull, lt, lte } from 'drizzle-orm'
import { isHosted } from './config.js'
import type { Deps } from './context.js'
import {
  businesses,
  paymentIntents,
  refunds,
  subscriptions,
  webhookDeliveries,
} from './db/schema.js'
import { type PostWebhook, postToAnyUrl, postToPublicUrl } from './public-fetch.js'
import { intentJson, refundJson, subscriptionJson } from './serialize.js'

/** Give up after this many attempts (~17 hours of backoff in total). */
export const MAX_ATTEMPTS = 17

/** Seconds to wait after the nth failed attempt: 2, 4, 8 … capped at 4 hours. */
export const backoffSeconds = (attempt: number) => Math.min(2 ** attempt, 4 * 3600)

/**
 * Delivers queued webhooks. Each delivery row is one event for one intent or refund (whatever
 * settles it inserts it once). The body is built at send time from that record; the event id and created
 * time are fixed, so a retry sends the same event. A 2xx marks it delivered.
 */
export function startWebhookWorker(
  deps: Deps,
  intervalMs = 1000,
  post: PostWebhook = isHosted ? postToPublicUrl : postToAnyUrl,
) {
  let busy = false

  async function deliverDue() {
    if (busy) return
    busy = true
    try {
      const due = await deps.db
        .select()
        .from(webhookDeliveries)
        .where(
          and(
            isNull(webhookDeliveries.deliveredAt),
            lte(webhookDeliveries.nextAttemptAt, deps.now()),
            // Here, not after the limit: used-up ones are the oldest, and would crowd out the rest.
            lt(webhookDeliveries.attempts, MAX_ATTEMPTS),
          ),
        )
        .orderBy(asc(webhookDeliveries.nextAttemptAt))
        .limit(20)
      for (const d of due) await deliver(d)
    } finally {
      busy = false
    }
  }

  /** What the event is about, as it is now. */
  async function subject(id: string) {
    if (id.startsWith('re_')) {
      const [refund] = await deps.db.select().from(refunds).where(eq(refunds.id, id))
      return refund && refundJson(refund)
    }
    if (id.startsWith('sub_')) {
      // A late payment is told once for each payment, so its number follows the id.
      const [sub] = await deps.db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, id.split(':')[0] ?? id))
      return sub && subscriptionJson(sub)
    }
    const [intent] = await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, id))
    return intent && intentJson(intent)
  }

  async function deliver(d: typeof webhookDeliveries.$inferSelect) {
    const [b] = await deps.db.select().from(businesses).where(eq(businesses.id, d.businessId))
    const data = await subject(d.intentId)
    if (!b || !data) return
    if (!b.webhookUrl) {
      // Nowhere to send yet; look again in a minute (the business may add a URL).
      await deps.db
        .update(webhookDeliveries)
        .set({ nextAttemptAt: deps.now() + 60_000, lastError: 'no webhook url' })
        .where(eq(webhookDeliveries.id, d.id))
      return
    }
    const meta = JSON.parse(d.payload) as { created: number }
    const body = JSON.stringify({
      id: d.id,
      type: d.type,
      created: meta.created,
      data,
    })
    let error: string | null = null
    try {
      const status = await post(b.webhookUrl, {
        headers: {
          'content-type': 'application/json',
          [SIGNATURE_HEADER]: await signWebhook(body, b.webhookSecret),
        },
        body,
        timeoutMs: 10_000,
      })
      if (status < 200 || status > 299) error = `HTTP ${status}`
    } catch (err) {
      error = (err as Error).message
    }
    const attempts = d.attempts + 1
    await deps.db
      .update(webhookDeliveries)
      .set(
        error
          ? {
              attempts,
              lastError: error,
              nextAttemptAt: deps.now() + backoffSeconds(attempts) * 1000,
            }
          : { attempts, lastError: null, deliveredAt: deps.now() },
      )
      .where(eq(webhookDeliveries.id, d.id))
  }

  const timer = setInterval(() => void deliverDue(), intervalMs)
  return { deliverDue, stop: () => clearInterval(timer) }
}
