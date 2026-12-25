import { eq } from 'drizzle-orm'
import { expect, it } from 'vitest'
import type { Deps } from '../src/context.js'
import { openDb } from '../src/db/index.js'
import { kv } from '../src/db/schema.js'
import { placeOn } from '../src/watcher/place.js'

it('keeps its place in memory and writes it down every 15 minutes', async () => {
  let now = 1_000_000
  const db = openDb(':memory:')
  const deps = { db, now: () => now } as unknown as Deps
  const written = async () => (await db.select().from(kv).where(eq(kv.key, 'place')))[0]?.value

  const place = placeOn(deps, 'place')
  expect(await place.get()).toBeNull()
  await place.set('1')
  expect(await written()).toBe('1')

  now += 14 * 60_000
  await place.set('2')
  expect(await place.get()).toBe('2')
  expect(await written()).toBe('1')
  // A restart goes back to what was written, and reads on from there.
  expect(await placeOn(deps, 'place').get()).toBe('1')

  now += 60_000
  await place.set('3')
  expect(await written()).toBe('3')
})
