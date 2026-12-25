import { xdr } from '@stellar/stellar-sdk'
import { and, eq } from 'drizzle-orm'
import type { Deps } from './context.js'
import { refunds } from './db/schema.js'
import { newId } from './ids.js'
import { refundJson } from './serialize.js'

export type RefundRow = typeof refunds.$inferSelect

/** Sending takes less than this. One still going after it may have lost its answer. */
const SLOW_MS = 90_000
/** Longer than an owner's approval stays good: after this, one that hasn't landed never will. */
const GONE_MS = 10 * 60_000

/** One refund, or undefined. */
export const findRefund = async (deps: Deps, id: string): Promise<RefundRow | undefined> =>
  (await deps.db.select().from(refunds).where(eq(refunds.id, id)))[0]

/** Move a refund on, only from the state it was read in: two requests can't both do it. */
export async function moveRefund(
  deps: Deps,
  row: RefundRow,
  to: Partial<RefundRow>,
): Promise<RefundRow | null> {
  const done = await deps.db
    .update(refunds)
    .set({ ...to, updatedAt: deps.now() })
    .where(and(eq(refunds.id, row.id), eq(refunds.status, row.status)))
    .returning()
  return done[0] ?? null
}

/** Nothing was sent: back to the owner, with the reason. */
export const releaseRefund = (deps: Deps, row: RefundRow, problem: string) =>
  moveRefund(deps, row, { status: 'requested', signed: null, tx: null, problem })

/**
 * The money has gone back. In one step, so it is written down once: the refund closes, the charge
 * shows how much of it was returned, and its webhook is queued.
 */
export async function finishRefund(deps: Deps, row: RefundRow, tx: string): Promise<RefundRow> {
  const { sqlite } = deps.db
  const now = deps.now()
  sqlite.exec('BEGIN IMMEDIATE')
  let closed: boolean
  try {
    closed =
      sqlite
        .prepare(
          `UPDATE refunds SET status = 'refunded', tx = ?, problem = NULL, refunded_at = ?, updated_at = ?
           WHERE id = ? AND status = 'sending'`,
        )
        .run(tx, now, now, row.id).changes === 1
    if (closed) {
      const back = sqlite
        .prepare(
          `SELECT amount FROM refunds WHERE intent_id = ? AND event_id IS NULL AND status = 'refunded'`,
        )
        .all(row.intentId) as { amount: string }[]
      const total = back.reduce((sum, r) => sum + BigInt(r.amount), 0n)
      sqlite
        .prepare('UPDATE payment_intents SET refunded = ? WHERE id = ?')
        .run(total > 0n ? total.toString() : null, row.intentId)
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO webhook_deliveries
             (id, business_id, intent_id, type, payload, attempts, next_attempt_at)
           VALUES (?, ?, ?, 'refund.sent', ?, 0, ?)`,
        )
        .run(
          newId('evt'),
          row.businessId,
          row.id,
          JSON.stringify({ created: Math.floor(now / 1000) }),
          now,
        )
    }
    sqlite.exec('COMMIT')
  } catch (err) {
    sqlite.exec('ROLLBACK')
    throw err
  }
  const after = (await findRefund(deps, row.id)) ?? row
  if (closed) deps.publish(row.businessId, { type: 'refund.sent', data: refundJson(after) })
  return after
}

/**
 * Where a refund stands now. One whose answer was lost is settled by asking the chain: either it
 * carried this exact signed transfer, or the approval has run out and it never will.
 */
export async function refreshRefund(deps: Deps, row: RefundRow): Promise<RefundRow> {
  if (row.status !== 'sending' || !row.signed) return row
  const again = async (done: RefundRow | null) => done ?? (await findRefund(deps, row.id)) ?? row
  try {
    const state = row.tx ? await deps.chain.txState(row.tx) : 'unknown'
    if (row.tx && state === 'success') return await finishRefund(deps, row, row.tx)
    const age = deps.now() - row.updatedAt
    if (age < SLOW_MS) return row
    const { func, auth, at } = JSON.parse(row.signed) as {
      func: string
      auth: string[]
      at: number
    }
    const tx = await deps.chain.findSend(
      xdr.HostFunction.fromXdr(func, 'base64'),
      auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
      at,
    )
    if (tx) return await finishRefund(deps, row, tx)
    if (deps.now() - at > GONE_MS)
      return again(
        await releaseRefund(deps, row, 'It didn’t go through, so nothing was sent. Swipe again.'),
      )
  } catch (err) {
    console.warn(`refund ${row.id}: not looked up: ${(err as Error).message}`)
  }
  return row
}

/** Follows refunds on their way, so a business's server hears of one with nobody watching. */
export function startRefundWorker(deps: Deps, intervalMs = 15_000) {
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try {
      for (const row of await deps.db.select().from(refunds).where(eq(refunds.status, 'sending')))
        await refreshRefund(deps, row)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), intervalMs)
  return { tick, stop: () => clearInterval(timer) }
}
