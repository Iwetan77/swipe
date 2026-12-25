import { eq } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { kv } from '../db/schema.js'

/** How far back a restarted server may have to read again. */
const WRITE_EVERY = 15 * 60_000

export async function remember(deps: Deps, key: string, value: string) {
  await deps.db
    .insert(kv)
    .values({ key, value })
    .onConflictDoUpdate({ target: kv.key, set: { value } })
}

/**
 * Where a watcher has read up to on a chain. It moves every few seconds, and each write to the
 * database is one more file for the backup to store, fetch and merge, so it is kept in memory and
 * written down now and then. After a restart the last few minutes are read again, which changes
 * nothing: every payment and arrival is recorded once, by its own id.
 */
export function placeOn(deps: Deps, key: string) {
  let at: string | null = null
  let writtenAt = Number.NEGATIVE_INFINITY
  return {
    async get(): Promise<string | null> {
      if (at === null) {
        const [row] = await deps.db.select().from(kv).where(eq(kv.key, key))
        if (row) {
          at = row.value
          writtenAt = deps.now()
        }
      }
      return at
    },
    async set(value: string) {
      if (value === at) return
      if (deps.now() - writtenAt >= WRITE_EVERY) {
        await remember(deps, key, value)
        writtenAt = deps.now()
      }
      at = value
    },
  }
}
