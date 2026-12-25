import { and, eq, inArray, notInArray } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { cryptoPayments, paymentIntents } from '../db/schema.js'
import { settleCharge } from '../settle-charge.js'
import type { TopupProvider } from '../topup/provider.js'

export type CryptoRow = typeof cryptoPayments.$inferSelect

/** Slow chains and slow senders: how long after the address closes Swipe still looks. */
const LATE_MS = 24 * 60 * 60_000

/** Nothing the swap service says changes these. */
const FINAL: CryptoRow['status'][] = ['settling', 'settled', 'returning', 'refunded']

/** Record where the coins are. Never moves a payment out of a final state. */
export async function applyCrypto(
  deps: Deps,
  id: string,
  to: Partial<Pick<CryptoRow, 'problem'>> & Pick<CryptoRow, 'status'>,
) {
  await deps.db
    .update(cryptoPayments)
    .set({ ...to, updatedAt: deps.now() })
    .where(and(eq(cryptoPayments.id, id), notInArray(cryptoPayments.status, FINAL)))
}

/**
 * Follows charges being paid with a coin: asks the swap service whether the dollars have landed,
 * then pays the charge from Swipe's balance. Paying is safe to repeat (see `settleCharge`), so a
 * crash between paying and writing it down can neither pay a business twice nor skip it.
 */
export function startCryptoWorker(
  deps: Deps,
  provider: TopupProvider | null,
  opts: { intervalMs?: number; askEveryMs?: number } = {},
) {
  const askEvery = opts.askEveryMs ?? 10_000
  const asked = new Map<string, number>()
  let busy = false

  async function ask(row: CryptoRow) {
    if (!provider || provider.name !== row.provider) return
    const now = deps.now()
    if (row.status === 'waiting' && now > row.expiresAt + LATE_MS) {
      asked.delete(row.id)
      await applyCrypto(deps, row.id, { status: 'expired' })
      return
    }
    if (now - (asked.get(row.id) ?? 0) < askEvery) return
    asked.set(row.id, now)
    const [intent] = await deps.db
      .select({ amount: paymentIntents.amount })
      .from(paymentIntents)
      .where(eq(paymentIntents.id, row.intentId))
    if (!intent) return
    const due = BigInt(intent.amount)
    const s = await provider.state({ address: row.address, memo: row.memo, units: due })
    if (s.state === 'waiting') return
    if (s.state !== 'arrived') return applyCrypto(deps, row.id, { status: s.state })
    // The service was asked for the exact dollars. Fewer than that never pays a charge.
    if (s.units < due) {
      console.error(`crypto: ${row.id} brought ${s.units} of ${due}; to be returned`)
      await applyCrypto(deps, row.id, { status: 'returning', problem: 'too little arrived' })
    } else await applyCrypto(deps, row.id, { status: 'settling' })
  }

  async function settle(row: CryptoRow) {
    const result = await settleCharge(deps, row.intentId, row.id)
    if (!result) return
    if (!result.paid)
      console.error(`crypto: ${row.id} arrived but its charge is ${result.reason}; to be returned`)
    await deps.db
      .update(cryptoPayments)
      .set({
        ...(result.paid
          ? { status: 'settled' as const, ...(result.hash ? { settleTx: result.hash } : {}) }
          : { status: 'returning' as const, problem: result.reason }),
        updatedAt: deps.now(),
      })
      .where(eq(cryptoPayments.id, row.id))
    asked.delete(row.id)
    deps.poke()
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      const rows = await deps.db
        .select()
        .from(cryptoPayments)
        .where(inArray(cryptoPayments.status, ['waiting', 'arriving', 'settling']))
      for (const row of rows)
        await (row.status === 'settling' ? settle(row) : ask(row)).catch((err: Error) =>
          console.warn(`crypto: ${row.id} (${row.status}): ${err.message}`),
        )
    } finally {
      busy = false
    }
  }

  const timer = setInterval(() => void tick(), opts.intervalMs ?? 2000)
  return { tick, stop: () => clearInterval(timer) }
}
