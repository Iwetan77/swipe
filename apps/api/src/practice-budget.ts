import { eq, sql } from 'drizzle-orm'
import type { Deps } from './context.js'
import { kv } from './db/schema.js'

/**
 * Pretend money pays out real test dollars from Swipe's balance, so each way in has only so much a
 * day. Takes `units` from today's share, or answers false and takes nothing.
 */
export async function takeFromToday(deps: Deps, name: string, units: bigint, perDay: bigint) {
  const key = `${name}.day:${new Date(deps.now()).toISOString().slice(0, 10)}`
  const [spent] = await deps.db.select().from(kv).where(eq(kv.key, key))
  if (BigInt(spent?.value ?? 0) + units > perDay) return false
  await deps.db
    .insert(kv)
    .values({ key, value: units.toString() })
    .onConflictDoUpdate({
      target: kv.key,
      set: {
        value: sql`CAST(CAST(${kv.value} AS INTEGER) + CAST(${units.toString()} AS INTEGER) AS TEXT)`,
      },
    })
  return true
}
