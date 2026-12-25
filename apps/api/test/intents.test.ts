import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

async function setup() {
  const { chain, calls } = fakeChain()
  let time = Date.now()
  const deps = testDeps(chain, () => time)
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
  return { app, deps, calls, call, wait: (ms: number) => (time += ms) }
}

describe('payment intents', () => {
  it('refuses to create intents before the invoicing key is on-chain', async () => {
    const { call } = await setup()
    const res = await call('/v1/payment_intents', {
      method: 'POST',
      headers: { 'idempotency-key': 'k1' },
      body: JSON.stringify({ amount: '5' }),
    })
    expect(res.status).toBe(409)
  })

  it('requires an Idempotency-Key', async () => {
    const { call } = await setup()
    await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
    const res = await call('/v1/payment_intents', {
      method: 'POST',
      body: JSON.stringify({ amount: '5' }),
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'idempotency_key_required',
    )
  })

  it('prices items from the catalogue, never from the client', async () => {
    const { call, calls } = await setup()
    await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
    const p = (await (
      await call('/v1/products', {
        method: 'POST',
        body: JSON.stringify({ name: 'Loaf', price: '3.25' }),
      })
    ).json()) as { id: string }
    const res = await call('/v1/payment_intents', {
      method: 'POST',
      headers: { 'idempotency-key': 'order-1' },
      // A price sneaked into the item is not part of the schema; the catalogue price wins.
      body: JSON.stringify({ items: [{ product_id: p.id, quantity: 3, price: '0.01' }] }),
    })
    expect(res.status).toBe(201)
    const intent = (await res.json()) as { amount: string; amount_units: string; pay_to: string }
    expect(intent.amount).toBe('9.75')
    expect(intent.amount_units).toBe('97500000')
    expect(intent.pay_to.startsWith('W')).toBe(true)
    expect(calls.find((c) => c.fn === 'createInvoice')).toBeTruthy()
  })

  it('returns the same intent for a retried key, and refuses a reused key with a new body', async () => {
    const { call } = await setup()
    await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
    const make = (amount: string) =>
      call('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': 'same' },
        body: JSON.stringify({ amount }),
      })
    const first = (await (await make('7.00')).json()) as { id: string }
    const retry = await make('7.00')
    expect(retry.status).toBe(200)
    expect(retry.headers.get('idempotent-replayed')).toBe('true')
    expect(((await retry.json()) as { id: string }).id).toBe(first.id)
    expect((await make('8.00')).status).toBe(409)
  })

  it('gives an order a new payment once its last one ran out unpaid', async () => {
    const { call, wait, deps } = await setup()
    await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
    const make = async (amount = '7.00') => {
      const res = await call('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': 'order-9' },
        body: JSON.stringify({ amount }),
      })
      return { status: res.status, id: ((await res.json()) as { id: string }).id }
    }
    const first = await make()
    // Money sent in its last seconds may not have been seen yet.
    wait(31 * 60_000)
    expect((await make()).id).toBe(first.id)
    wait(5 * 60_000)
    const both = await Promise.all([make('8.00'), make('8.00')])
    expect(both[0].id).not.toBe(first.id)
    expect(both[1].id).toBe(both[0].id)
    // A paid order stays paid, however late it's asked for.
    deps.db.sqlite.prepare("UPDATE payment_intents SET status = 'paid'").run()
    wait(48 * 3_600_000)
    expect(await make('8.00')).toEqual({ status: 200, id: both[0].id })
  })

  it('rejects amounts that are not plain positive decimals', async () => {
    const { call } = await setup()
    await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
    for (const [i, amount] of ['0', '-1', '1e3', '0.00000001'].entries()) {
      const res = await call('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': `bad-${i}` },
        body: JSON.stringify({ amount }),
      })
      expect(res.status).toBe(400)
    }
  })
})
