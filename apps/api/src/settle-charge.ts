import { and, eq, isNull, or } from 'drizzle-orm'
import type { Deps } from './context.js'
import { businesses, paymentIntents } from './db/schema.js'

/**
 * Pay a charge in USDC from Swipe's balance, once the customer's own money is final. Safe to repeat:
 * the registry takes one payment per charge. Null when there is no such charge.
 *
 * `by` is the naira or coin payment behind it. The registry only knows that Swipe paid, not whose
 * money it was for, so the first to get here has the charge, and any other is to be returned.
 */
export async function settleCharge(deps: Deps, intentId: string, by: string) {
  const [found] = await deps.db
    .select({ intent: paymentIntents, business: businesses })
    .from(paymentIntents)
    .innerJoin(businesses, eq(businesses.id, paymentIntents.businessId))
    .where(eq(paymentIntents.id, intentId))
  if (!found) return null
  const { intent, business } = found
  const mine = await deps.db
    .update(paymentIntents)
    .set({ settledBy: by })
    .where(
      and(
        eq(paymentIntents.id, intentId),
        or(isNull(paymentIntents.settledBy), eq(paymentIntents.settledBy, by)),
      ),
    )
    .returning({ id: paymentIntents.id })
  if (!mine.length) return { paid: false as const, reason: 'already paid another way' }
  return deps.chain.settleInvoice({
    merchant: business.account,
    id: BigInt(intent.invoiceId),
    token: intent.token,
    amount: BigInt(intent.amount),
  })
}
