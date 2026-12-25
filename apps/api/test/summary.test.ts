import { ChainRejected, type OnChainInvoice } from '@swipe/chain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { paymentIntents } from '../src/db/index.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

// 2027-01-15 10:00 UTC, which is 11:00 in Lagos.
const NOW = Date.UTC(2027, 0, 15, 10, 0)

const PAID: OnChainInvoice = {
  token: 'C',
  amount: 30_000_000n,
  expiresAt: 0n,
  status: 'Paid',
  payer: ACCOUNT,
}

async function setup(overrides: Partial<ChainPort> = {}) {
  const { chain, calls } = fakeChain(overrides)
  const deps = testDeps(chain, () => NOW)
  const app = createApp(deps)
  const reg = await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Bakery', account: ACCOUNT }),
  })
  const biz = (await reg.json()) as { api_key: string }
  const auth = { authorization: `Bearer ${biz.api_key}`, 'content-type': 'application/json' }
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { ...auth, ...(init.headers as object) } })
  await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
  let n = 0
  const charge = async (amount: string) => {
    const res = await call('/v1/payment_intents', {
      method: 'POST',
      headers: { 'idempotency-key': `k${n++}` },
      body: JSON.stringify({ amount }),
    })
    return ((await res.json()) as { id: string }).id
  }
  const markPaid = (id: string, paidAt: number) =>
    deps.db.update(paymentIntents).set({ status: 'paid', paidAt }).where(eq(paymentIntents.id, id))
  return { deps, calls, call, charge, markPaid }
}

describe('summary', () => {
  it('counts what was paid today in the business time zone, hour by hour', async () => {
    const { call, charge, markPaid } = await setup()
    await markPaid(await charge('2.50'), Date.UTC(2027, 0, 15, 8, 30)) // 09:30 Lagos
    await markPaid(await charge('1.25'), Date.UTC(2027, 0, 15, 9, 10)) // 10:10 Lagos
    // 23:30 UTC on the 14th is already the 15th in Lagos, but still the 14th in UTC.
    await markPaid(await charge('4.00'), Date.UTC(2027, 0, 14, 23, 30))
    await charge('9.99') // open, not paid

    const lagos = (await (await call('/v1/summary?tz=Africa/Lagos')).json()) as {
      today: { date: string; total_units: string; count: number }
      hourly: { hour: number; total_units: string; count: number }[]
      daily: { date: string; total_units: string }[]
      open_intents: number
      all_time: { count: number }
      last_paid_at: string
    }
    expect(lagos.today).toEqual({ date: '2027-01-15', total_units: '77500000', count: 3 })
    expect(lagos.hourly[9]).toEqual({ hour: 9, total_units: '25000000', count: 1 })
    expect(lagos.hourly[0]).toEqual({ hour: 0, total_units: '40000000', count: 1 })
    expect(lagos.daily).toHaveLength(14)
    expect(lagos.daily.at(-1)?.date).toBe('2027-01-15')
    expect(lagos.open_intents).toBe(1)
    expect(lagos.all_time.count).toBe(3)
    expect(lagos.last_paid_at).toBe(new Date(Date.UTC(2027, 0, 15, 9, 10)).toISOString())

    const utc = (await (await call('/v1/summary?tz=UTC')).json()) as typeof lagos
    expect(utc.today.count).toBe(2)
    expect(utc.daily.at(-2)).toMatchObject({ date: '2027-01-14', total_units: '40000000' })
  })

  it('refuses a time zone it does not know', async () => {
    const { call } = await setup()
    expect((await call('/v1/summary?tz=Mars/Olympus')).status).toBe(400)
  })
})

describe('cancel', () => {
  it('cancels the registry invoice, then closes the intent', async () => {
    const { call, calls, charge } = await setup()
    const id = await charge('3.00')
    const res = await call(`/v1/payment_intents/${id}/cancel`, { method: 'POST' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { status: string }).status).toBe('canceled')
    expect(calls.filter((c) => c.fn === 'cancelInvoice')).toHaveLength(1)
    // Cancelling twice is harmless.
    expect((await call(`/v1/payment_intents/${id}/cancel`, { method: 'POST' })).status).toBe(200)
    expect(calls.filter((c) => c.fn === 'cancelInvoice')).toHaveLength(1)
  })

  it('closes a charge the chain had already cancelled', async () => {
    const { call, charge } = await setup({
      cancelInvoice: async () => {
        throw new ChainRejected('invoice registry refused: NotOpen')
      },
      readInvoice: async () => ({ ...PAID, status: 'Cancelled' }),
    })
    const res = await call(`/v1/payment_intents/${await charge('3.00')}/cancel`, { method: 'POST' })
    expect(((await res.json()) as { status: string }).status).toBe('canceled')
  })

  it('refuses when the chain says the invoice is no longer open', async () => {
    const inv: OnChainInvoice = { ...PAID }
    const { call, charge, deps } = await setup({
      cancelInvoice: async () => {
        throw new ChainRejected('invoice registry refused: NotOpen')
      },
      readInvoice: async () => inv,
    })
    const id = await charge('3.00')
    const cancel = () => call(`/v1/payment_intents/${id}/cancel`, { method: 'POST' })
    const res = await cancel()
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).toContain('just went through')
    // Refused for some other reason: it is still open, and must not be called paid.
    inv.status = 'Open'
    expect(JSON.stringify(await (await cancel()).json())).toContain('still open')
    const [row] = await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, id))
    expect(row?.status).toBe('requires_payment')
  })

  it('refuses to cancel a paid charge', async () => {
    const { call, charge, markPaid } = await setup()
    const id = await charge('3.00')
    await markPaid(id, NOW)
    expect((await call(`/v1/payment_intents/${id}/cancel`, { method: 'POST' })).status).toBe(409)
  })
})
