import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { businesses, isUniqueViolation, kv, openDb } from '../src/db/index.js'

describe('db', () => {
  it('round-trips rows and enforces unique keys', async () => {
    const db = openDb(':memory:')
    const row = {
      id: 'biz_1',
      name: 'Ada Bakery',
      account: 'CABC',
      apiKeyHash: 'h1',
      invoicingSecret: 's',
      webhookSecret: 'w',
      createdAt: 1,
    }
    await db.insert(businesses).values(row)
    const [got] = await db.select().from(businesses).where(eq(businesses.id, 'biz_1'))
    expect(got?.name).toBe('Ada Bakery')
    expect(got?.invoicingRuleId).toBeNull()
    const dup = await db
      .insert(businesses)
      .values({ ...row, id: 'biz_2' })
      .catch((e: unknown) => e)
    expect(isUniqueViolation(dup)).toBe(true)
  })

  it('upserts key/value state', async () => {
    const db = openDb(':memory:')
    await db.insert(kv).values({ key: 'k', value: '1' })
    await db
      .insert(kv)
      .values({ key: 'k', value: '2' })
      .onConflictDoUpdate({ target: kv.key, set: { value: '2' } })
    const rows = await db.select().from(kv)
    expect(rows).toEqual([{ key: 'k', value: '2' }])
  })
})
