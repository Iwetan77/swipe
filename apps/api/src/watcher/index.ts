import { and, eq, lt } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { businesses, paymentIntents } from '../db/schema.js'
import { intentJson } from '../serialize.js'
import { placeOn, remember } from './place.js'
import { type PaymentEvent, settle } from './settle.js'
import { type EventPage, latestLedger, readEvents } from './source.js'

const CURSOR = 'watcher.cursor'
const GAP = 'watcher.gap'

/** The ledger an RPC cursor stands in. Its first part is the ledger number shifted left by 32. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split('-')[0] || 0) >> 32n)

export interface WatcherOptions {
  intervalMs: number
  /** Where to start on a fresh database; defaults to a few ledgers back. */
  startLedger?: number
  read?: typeof readEvents
}

/**
 * Follows the chain and settles payments. Each tick reads every page of new events from the
 * its cursor, settles them, then moves the cursor. A restart replays a few minutes of them, which
 * is safe because settlement is idempotent per event id. If the saved position has fallen
 * out of the RPC's retention window (the API was off for days), it records the gap and resumes
 * from the oldest ledger the RPC still has.
 */
export function startWatcher(deps: Deps, opts: WatcherOptions) {
  const read = opts.read ?? readEvents
  const place = placeOn(deps, CURSOR)
  let highestLatest = 0
  /** When a tick last read the chain through to the end. */
  let caughtUpAt = 0
  let running = false
  let again = false
  let stopped = false

  async function position(): Promise<{ cursor: string } | { startLedger: number }> {
    const cursor = await place.get()
    if (cursor) return { cursor }
    return { startLedger: opts.startLedger ?? (await latestLedger()) - 5 }
  }

  async function readFrom(from: Awaited<ReturnType<typeof position>>): Promise<EventPage> {
    try {
      return await read(from)
    } catch (err) {
      const msg = (err as Error).message ?? ''
      // Our position is older than what the RPC keeps: say so, and continue from its oldest.
      if (/out of range|before|oldest|startLedger must be/i.test(msg)) {
        const probe = await read({ startLedger: (await latestLedger()) - 5 })
        await remember(
          deps,
          GAP,
          JSON.stringify({ at: deps.now(), resumedFrom: probe.oldestLedger, reason: msg }),
        )
        console.error(`watcher: lost position (${msg}); resuming from ledger ${probe.oldestLedger}`)
        return read({ startLedger: probe.oldestLedger })
      }
      throw err
    }
  }

  async function tick() {
    let from = await position()
    // A long way behind, this takes several ticks. Until then `state` says it is not keeping up.
    for (let page = 0; page < 50; page++) {
      const res = await readFrom(from)
      // A load-balanced RPC can answer from a node that's behind. Ignore answers older than
      // what we've already seen rather than move our cursor backwards.
      if (res.latestLedger < highestLatest - 2) return
      highestLatest = Math.max(highestLatest, res.latestLedger)
      for (const p of res.payments) await apply(p)
      await place.set(res.cursor)
      // A page with nothing for us is not the end: most of what goes by is other people's. The end
      // is when the page reached the newest ledger, or didn't move.
      if (
        ledgerOf(res.cursor) >= res.latestLedger ||
        ('cursor' in from && from.cursor === res.cursor)
      ) {
        caughtUpAt = deps.now()
        // Only now: a charge that looks unpaid may have been paid in a ledger not read yet.
        await expireOld()
        return
      }
      from = { cursor: res.cursor }
    }
  }

  async function apply(p: PaymentEvent) {
    const result = settle(deps.db.sqlite, p, deps.now())
    if (result.outcome === 'already_seen' || result.outcome === 'not_ours') return
    console.log(`watcher: ${p.kind} payment ${p.txHash.slice(0, 10)}… -> ${result.outcome}`)
    if (!result.intentId || !result.businessId) return
    const [intent] = await deps.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, result.intentId))
    if (!intent) return
    deps.publish(result.businessId, {
      type: result.outcome === 'settled' ? 'payment_intent.paid' : `payment.${result.outcome}`,
      data: intentJson(intent),
    })
    // Paid by a plain transfer: close the registry invoice so it can't also be paid there.
    if (result.outcome === 'settled' && p.kind === 'transfer' && intent.onChain)
      void closeInvoice(intent)
  }

  async function closeInvoice(intent: typeof paymentIntents.$inferSelect) {
    const [b] = await deps.db.select().from(businesses).where(eq(businesses.id, intent.businessId))
    if (!b || b.invoicingRuleId === null) return
    await deps.chain
      .cancelInvoice(
        { account: b.account, ruleId: b.invoicingRuleId, secret: b.invoicingSecret },
        BigInt(intent.invoiceId),
      )
      .catch((err: Error) =>
        console.warn(`could not close registry invoice ${intent.invoiceId}: ${err.message}`),
      )
  }

  async function expireOld() {
    await deps.db
      .update(paymentIntents)
      .set({ status: 'expired' })
      .where(
        and(
          eq(paymentIntents.status, 'requires_payment'),
          lt(paymentIntents.expiresAt, deps.now() - 60_000),
        ),
      )
  }

  /** Run a tick now, or right after the current one if one is running. */
  async function run() {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        await tick()
      } while (again)
    } catch (err) {
      console.error('watcher:', (err as Error).message)
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    if (!stopped) void run()
  }, opts.intervalMs)
  void run()

  return {
    poke: () => void run(),
    /** The newest ledger read, and whether the watcher has kept up in the last minute. */
    state: () => ({ ledger: highestLatest, watching: deps.now() - caughtUpAt < 60_000 }),
    /** Run one full tick and wait for it (tests and scripts). */
    tick: run,
    stop: () => {
      stopped = true
      clearInterval(timer)
    },
  }
}
