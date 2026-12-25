import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { openDb, paymentIntents } from '../src/db/index.js'
import { registerOnChain } from '../src/routes/intents.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

async function setup() {
  const { chain, calls } = fakeChain()
  const deps = testDeps(chain)
  const app = createApp(deps)
  let n = 0
  const as = (key: string) => async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        'idempotency-key': `k${n++}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
    return { status: res.status, body: (await res.json()) as any }
  }
  const reg = await as('')('POST', '/v1/businesses', { name: 'Ada Shop', account: ACCOUNT })
  const own = as(reg.body.api_key)
  await own('POST', '/v1/business/activate', { rule_id: 1 })
  return { deps, calls, as, own, webhookSecret: reg.body.webhook_secret as string }
}

describe('taking payments in an app', () => {
  it('keeps the app’s order details, and tells checkout only where to go back to', async () => {
    const { deps, own } = await setup()
    const made = await own('POST', '/v1/payment_intents', {
      amount: '12.50',
      success_url: 'https://shop.example/thanks?order=7',
      cancel_url: 'https://shop.example/cart',
      metadata: { order: '7' },
    })
    expect(made.body).toMatchObject({ metadata: { order: '7' } })
    const open = await own('GET', `/v1/checkout/${made.body.id}`)
    expect(open.body).toMatchObject({ success_url: null, cancel_url: 'https://shop.example/cart' })
    expect(open.body.metadata).toBeUndefined()

    await deps.db
      .update(paymentIntents)
      .set({ status: 'paid', paidAt: 1 })
      .where(eq(paymentIntents.id, made.body.id))
    const paid = await own('GET', `/v1/checkout/${made.body.id}`)
    expect(paid.body.success_url).toBe(
      `https://shop.example/thanks?order=7&payment_intent=${made.body.id}`,
    )
  })

  it('gives checkout the look the app asked for, and only a look', async () => {
    const { own } = await setup()
    const look = { color: '#1D4ED8', theme: 'dark', radius: 0 }
    const made = await own('POST', '/v1/payment_intents', { amount: '3.00', appearance: look })
    const seen = async (id: string) => (await own('GET', `/v1/checkout/${id}`)).body.appearance
    expect(await seen(made.body.id)).toEqual({ ...look, color: '#1d4ed8' })
    const plain = await own('POST', '/v1/payment_intents', { amount: '3.00' })
    expect(await seen(plain.body.id)).toBeNull()

    for (const appearance of [
      { color: 'red' },
      { color: '#1d4ed8;background:url(//x)' },
      { theme: 'neon' },
      { radius: 400 },
      { css: 'body{display:none}' },
    ])
      expect((await own('POST', '/v1/payment_intents', { amount: '3', appearance })).status).toBe(
        400,
      )
  })

  it('tells a payment an app opened from a charge made in Swipe, paid or not', async () => {
    const { deps, own } = await setup()
    const fromApp = async (extra: object) => {
      const made = await own('POST', '/v1/payment_intents', { amount: '3.00', ...extra })
      const look = async () => (await own('GET', `/v1/checkout/${made.body.id}`)).body.from_app
      const before = await look()
      await deps.db
        .update(paymentIntents)
        .set({ status: 'paid', paidAt: 1 })
        .where(eq(paymentIntents.id, made.body.id))
      return [before, await look()]
    }
    expect(await fromApp({})).toEqual([false, false])
    expect(await fromApp({ appearance: { color: '#1d4ed8' } })).toEqual([true, true])
    expect(await fromApp({ success_url: 'https://shop.example/thanks' })).toEqual([true, true])
    expect(await fromApp({ cancel_url: 'https://shop.example/cart' })).toEqual([true, true])
  })

  it('refuses to send a customer anywhere that isn’t a web page', async () => {
    const { own } = await setup()
    for (const success_url of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'http://shop.example/thanks',
      '/thanks',
      'https://swipe@evil.example/',
    ]) {
      const res = await own('POST', '/v1/payment_intents', { amount: '1', success_url })
      expect(res.status, success_url).toBe(400)
    }
    const local = await own('POST', '/v1/payment_intents', {
      amount: '1',
      success_url: 'http://localhost:4000/thanks',
    })
    expect(local.status).toBe(201)
  })

  it('gives an app its own key, which can’t make or see keys and can be ended', async () => {
    const { as, own, webhookSecret } = await setup()
    const made = await own('POST', '/v1/business/app_keys', { name: 'Website' })
    expect(made.status).toBe(201)
    const app = as(made.body.secret)
    expect((await app('POST', '/v1/payment_intents', { amount: '5' })).status).toBe(201)

    expect((await app('POST', '/v1/business/app_keys', { name: 'More' })).status).toBe(403)
    expect((await app('GET', '/v1/business/app_keys')).status).toBe(403)
    expect((await app('GET', '/v1/business/webhook_secret')).status).toBe(403)
    expect((await app('PATCH', '/v1/business', { name: 'Mine now' })).status).toBe(403)

    const list = await own('GET', '/v1/business/app_keys')
    expect(list.body.data).toMatchObject([{ name: 'Website', hint: made.body.secret.slice(-4) }])
    expect(JSON.stringify(list.body)).not.toContain(made.body.secret)
    const secret = await own('GET', '/v1/business/webhook_secret')
    expect(secret.body.webhook_secret).toBe(webhookSecret)

    await own('DELETE', `/v1/business/app_keys/${made.body.id}`)
    expect((await app('POST', '/v1/payment_intents', { amount: '5' })).status).toBe(401)
  })

  it('puts an invoice in the registry once, however many ask at the same time', async () => {
    const { deps, calls, own } = await setup()
    const { body } = await own('POST', '/v1/payment_intents', { amount: '5' })
    const [row] = await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, body.id))
    const business = await deps.db.query.businesses.findFirst()
    if (!row || !business) throw new Error('missing')
    calls.length = 0
    const fresh = { ...row, onChain: false }
    const asked = [1, 2, 3].map(() => registerOnChain(deps, business, fresh))
    expect(await Promise.all(asked)).toEqual([true, true, true])
    expect(calls.filter((c) => c.fn === 'createInvoice')).toHaveLength(1)
  })
})

it('adds the new columns to a database that was already in use', () => {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-db-'))
  const path = join(dir, 'swipe.db')
  try {
    const first = openDb(path)
    first.sqlite.exec('ALTER TABLE payment_intents DROP COLUMN metadata')
    first.sqlite.close()
    openDb(path).sqlite.close()
    openDb(path).sqlite.close()
    const db = new DatabaseSync(path)
    const cols = db.prepare("SELECT name FROM pragma_table_info('payment_intents')").all()
    expect(cols.filter((c) => c.name === 'metadata')).toHaveLength(1)
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
