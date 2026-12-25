import { createHash } from 'node:crypto'
import { and, eq, inArray, notInArray } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { topups } from '../db/schema.js'
import type { NairaProvider } from '../naira/provider.js'
import type { TopupProvider } from './provider.js'

export type TopupRow = typeof topups.$inferSelect

/** Slow chains and slow senders: how long after the address closes Swipe still looks. */
const LATE_MS = 24 * 60 * 60_000

/** Nothing the service says changes these. */
const FINAL: TopupRow['status'][] = ['crediting', 'credited', 'refunded']

/**
 * The payout contract's number for one try at crediting this top-up. A number runs once, so a try
 * whose answer was lost keeps its number, and only a try the token refused is followed by another.
 */
export const batchOf = (id: string, attempt = 0) =>
  createHash('sha256')
    .update(attempt === 0 ? `topup:${id}` : `topup:${id}:${attempt}`)
    .digest()
    .readBigUInt64BE()

/** After a refused credit, how long until the next: a minute, then twice as long, up to an hour. */
const REST_MS = 60_000
const MOST_REST_MS = 60 * 60_000

/** Record where the money is. `units` is what arrived, and is only given once it is final. */
export async function applyTopup(
  deps: Deps,
  id: string,
  to: { status: 'arriving' | 'review' | 'refunded' } | { status: 'crediting'; units: bigint },
) {
  await deps.db
    .update(topups)
    .set({
      status: to.status,
      ...(to.status === 'crediting' ? { units: to.units.toString() } : {}),
      updatedAt: deps.now(),
    })
    .where(and(eq(topups.id, id), notInArray(topups.status, FINAL)))
}

/**
 * Follows top-ups: asks each service whether the money has arrived, then passes it on to the
 * person's account in USDC. Crediting is safe to repeat (see `creditOnce`), so a crash between
 * paying and writing it down can neither pay twice nor skip it.
 */
export function startTopupWorker(
  deps: Deps,
  crypto: TopupProvider | null,
  naira: NairaProvider | null,
  opts: { intervalMs?: number; askEveryMs?: number } = {},
) {
  const askEvery = opts.askEveryMs ?? 10_000
  const asked = new Map<string, number>()
  /** Credits the token refused, and when to try each again. */
  const resting = new Map<string, { until: number; next: number }>()
  let busy = false

  async function ask(row: TopupRow) {
    const now = deps.now()
    if (row.status === 'waiting' && now > row.expiresAt + LATE_MS) {
      asked.delete(row.id)
      await deps.db
        .update(topups)
        .set({ status: 'expired', updatedAt: now })
        .where(and(eq(topups.id, row.id), eq(topups.status, 'waiting')))
      return
    }
    if (now - (asked.get(row.id) ?? 0) < askEvery) return
    asked.set(row.id, now)
    const units = BigInt(row.units)
    if (row.method === 'naira') {
      if (!naira || naira.name !== row.provider) return
      const state = await naira.state(row.ref, row.createdAt)
      // A one-time bank account takes one exact amount, so what was asked for is what came.
      if (state === 'completed') await applyTopup(deps, row.id, { status: 'crediting', units })
      else if (state === 'received') await applyTopup(deps, row.id, { status: 'arriving' })
      else if (state === 'review') await applyTopup(deps, row.id, { status: 'review' })
      else if (state === 'failed') await applyTopup(deps, row.id, { status: 'refunded' })
      return
    }
    if (!crypto || crypto.name !== row.provider) return
    const s = await crypto.state({ address: row.ref, memo: row.memo, units })
    if (s.state === 'arrived')
      await applyTopup(deps, row.id, { status: 'crediting', units: s.units })
    else if (s.state !== 'waiting') await applyTopup(deps, row.id, { status: s.state })
  }

  async function credit(row: TopupRow) {
    const rest = resting.get(row.id)
    if (rest && deps.now() < rest.until) return
    let done = null
    for (let attempt = 0; !done?.credited; attempt++) {
      done = await deps.chain.creditOnce(batchOf(row.id, attempt), row.account, BigInt(row.units))
      // Refused just now, most likely because Swipe is short of dollars: nothing has moved.
      if (!done.credited && done.hash) {
        const wait = rest?.next ?? REST_MS
        const next = Math.min(wait * 2, MOST_REST_MS)
        resting.set(row.id, { until: deps.now() + wait, next })
        throw new Error(`credit to ${row.account} refused in ${done.hash}; trying again later`)
      }
    }
    asked.delete(row.id)
    resting.delete(row.id)
    await deps.db
      .update(topups)
      .set({ status: 'credited', creditTx: done.hash, updatedAt: deps.now() })
      .where(eq(topups.id, row.id))
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      const rows = await deps.db
        .select()
        .from(topups)
        .where(inArray(topups.status, ['waiting', 'arriving', 'review', 'crediting']))
      for (const row of rows)
        await (row.status === 'crediting' ? credit(row) : ask(row)).catch((err: Error) =>
          console.warn(`topup: ${row.id} (${row.status}): ${err.message}`),
        )
    } finally {
      busy = false
    }
  }

  const timer = setInterval(() => void tick(), opts.intervalMs ?? 2000)
  return { tick, stop: () => clearInterval(timer) }
}
