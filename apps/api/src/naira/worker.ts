import { and, eq, inArray, notInArray } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { businesses, nairaPayments, paymentIntents } from '../db/schema.js'
import type { NairaProvider, NairaState } from './provider.js'

export type NairaRow = typeof nairaPayments.$inferSelect

/** How long after an account closes Swipe still asks about it. The bank's webhook has no limit. */
const LATE_MS = 60 * 60_000

/** Nothing the bank says changes these. */
const FINAL: NairaRow['status'][] = ['settling', 'settled', 'returning', 'failed']

/** Record what the bank says. Never moves a payment backwards or out of a final state. */
export async function applyNaira(deps: Deps, id: string, state: NairaState) {
  if (state === 'waiting') return
  const status = state === 'completed' ? 'settling' : state
  await deps.db
    .update(nairaPayments)
    .set({ status, updatedAt: deps.now() })
    .where(and(eq(nairaPayments.id, id), notInArray(nairaPayments.status, FINAL)))
}

/**
 * Follows naira payments: asks the bank about open ones, and once a customer's naira is final, pays
 * their charge in USDC from Swipe's balance. Paying is safe to repeat (see `settleInvoice`), so a
 * crash between paying and writing it down cannot pay a business twice or skip it.
 */
export function startNairaWorker(
  deps: Deps,
  provider: NairaProvider | null,
  opts: { intervalMs?: number; askEveryMs?: number } = {},
) {
  const askEvery = opts.askEveryMs ?? 10_000
  const asked = new Map<string, number>()
  let busy = false

  async function ask(row: NairaRow) {
    if (!provider || row.provider !== provider.name) return
    const now = deps.now()
    // Its customer moved on, or never sent anything: stop asking.
    if (row.status === 'waiting' && now > row.expiresAt + LATE_MS) {
      await deps.db
        .update(nairaPayments)
        .set({ status: 'expired', updatedAt: now })
        .where(and(eq(nairaPayments.id, row.id), eq(nairaPayments.status, 'waiting')))
      return
    }
    if (now - (asked.get(row.id) ?? 0) < askEvery) return
    asked.set(row.id, now)
    await applyNaira(deps, row.id, await provider.state(row.ref, row.createdAt))
  }

  async function settle(row: NairaRow) {
    const [found] = await deps.db
      .select({ intent: paymentIntents, business: businesses })
      .from(paymentIntents)
      .innerJoin(businesses, eq(businesses.id, paymentIntents.businessId))
      .where(eq(paymentIntents.id, row.intentId))
    if (!found) return
    const { intent, business } = found
    const result = await deps.chain.settleInvoice({
      merchant: business.account,
      id: BigInt(intent.invoiceId),
      token: intent.token,
      amount: BigInt(intent.amount),
    })
    if (!result.paid)
      console.error(`naira: ${row.id} arrived but its charge is ${result.reason}; to be returned`)
    await deps.db
      .update(nairaPayments)
      .set({
        ...(result.paid
          ? { status: 'settled' as const, ...(result.hash ? { settleTx: result.hash } : {}) }
          : { status: 'returning' as const, problem: result.reason }),
        updatedAt: deps.now(),
      })
      .where(eq(nairaPayments.id, row.id))
    asked.delete(row.id)
    deps.poke()
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      const rows = await deps.db
        .select()
        .from(nairaPayments)
        .where(inArray(nairaPayments.status, ['waiting', 'received', 'review', 'settling']))
      for (const row of rows)
        await (row.status === 'settling' ? settle(row) : ask(row)).catch((err: Error) =>
          console.warn(`naira: ${row.id} (${row.status}): ${err.message}`),
        )
    } finally {
      busy = false
    }
  }

  const timer = setInterval(() => void tick(), opts.intervalMs ?? 2000)
  return { tick, stop: () => clearInterval(timer) }
}
