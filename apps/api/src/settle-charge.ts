import { eq } from 'drizzle-orm'
import type { Deps } from './context.js'
import { businesses, paymentIntents } from './db/schema.js'

/**
 * Pay a charge in USDC from Swipe's balance, once the customer's own money is final. Safe to repeat:
 * the registry takes one payment per charge. Null when there is no such charge.
 */
export async function settleCharge(deps: Deps, intentId: string) {
  const [found] = await deps.db
    .select({ intent: paymentIntents, business: businesses })
    .from(paymentIntents)
    .innerJoin(businesses, eq(businesses.id, paymentIntents.businessId))
    .where(eq(paymentIntents.id, intentId))
  if (!found) return null
  const { intent, business } = found
  return deps.chain.settleInvoice({
    merchant: business.account,
    id: BigInt(intent.invoiceId),
    token: intent.token,
    amount: BigInt(intent.amount),
  })
}
