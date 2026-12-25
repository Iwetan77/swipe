import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { paymentIntents } from '../src/db/index.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

async function setup() {
  const { chain, calls } = fakeChain()
  const deps = testDeps(chain)
  const app = createApp(deps)
  const reg = await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Studio', account: ACCOUNT }),
  })
  const { api_key } = (await reg.json()) as { api_key: string }
  let n = 0
  const call = async (method: string, path: string, body?: unknown, key = `k${n++}`) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${api_key}`,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
    return { status: res.status, body: (await res.json()) as any }
  }
  await call('POST', '/v1/business/activate', { rule_id: 1 })
  const slugOf = (l: { url: string }) => l.url.split('/l/')[1]?.split('?')[0]
  return { deps, calls, call, slugOf }
}

describe('payment links', () => {
  it('opens a fresh payment for every customer, at the business’s price', async () => {
    const { deps, calls, call, slugOf } = await setup()
    const made = await call('POST', '/v1/links', { title: 'Logo design & more!', amount: '350' })
    expect(made.status).toBe(201)
    const slug = slugOf(made.body)
    expect(slug).toMatch(/^logo-design-more-[a-z0-9]{6}$/)

    const seen = await call('GET', `/v1/l/${slug}`)
    expect(seen.body).toEqual({
      object: 'payment_link',
      title: 'Logo design & more!',
      note: null,
      amount: '350',
      asset: 'USDC',
      ask_name: true,
      every: null,
      active: true,
      business: { name: 'Ada Studio' },
    })

    const ama = await call('POST', `/v1/l/${slug}/pay`, { name: 'Ama' })
    const kofi = await call('POST', `/v1/l/${slug}/pay`, { name: 'Kofi' })
    expect(ama.status).toBe(201)
    expect(ama.body.checkout).not.toBe(kofi.body.checkout)
    const pi = await call('GET', `/v1/payment_intents/${ama.body.checkout}`)
    expect(pi.body).toMatchObject({
      amount: '350',
      description: 'Logo design & more! · Ama',
      link: { id: made.body.id, payer_name: 'Ama' },
    })
    expect(calls.filter((c) => c.fn === 'createInvoice')).toHaveLength(2)

    // Only what was paid counts.
    await deps.db
      .update(paymentIntents)
      .set({ status: 'paid', paidAt: 1_800_000_000_000 })
      .where(eq(paymentIntents.id, ama.body.checkout))
    const after = await call('GET', `/v1/links/${made.body.id}`)
    expect(after.body).toMatchObject({ paid_count: 1, paid_amount: '350' })
    expect(after.body.payments).toMatchObject([{ payer_name: 'Ama', amount: '350' }])
    const list = await call('GET', '/v1/links')
    expect(list.body.data).toMatchObject([{ paid_count: 1, paid_amount: '350' }])
  })

  it('refuses another price, a missing name, and a link that is off', async () => {
    const { call, slugOf } = await setup()
    const { body: link } = await call('POST', '/v1/links', { title: 'Cake', amount: '20' })
    const pay = `/v1/l/${slugOf(link)}/pay`
    expect((await call('POST', pay, { name: 'A', amount: '1' })).body.error.code).toBe(
      'wrong_amount',
    )
    expect((await call('POST', pay, {})).body.error.code).toBe('name_required')
    const off = await call('PATCH', `/v1/links/${link.id}`, { active: false })
    expect(off.body.active).toBe(false)
    expect((await call('POST', pay, { name: 'A' })).body.error.code).toBe('link_off')
    await call('PATCH', `/v1/links/${link.id}`, { active: true })
    expect((await call('POST', pay, { name: 'A' })).status).toBe(201)
  })

  it('lets the customer choose the amount when there is no price', async () => {
    const { call, slugOf } = await setup()
    const { body: link } = await call('POST', '/v1/links', { title: 'Tips', ask_name: false })
    const pay = `/v1/l/${slugOf(link)}/pay`
    for (const amount of [undefined, '0', '0.001', '-5', 'ten', '1000001'])
      expect((await call('POST', pay, { amount })).status, String(amount)).toBe(400)
    const ok = await call('POST', pay, { amount: '7.50' })
    const pi = await call('GET', `/v1/payment_intents/${ok.body.checkout}`)
    expect(pi.body).toMatchObject({ amount: '7.5', description: 'Tips' })
  })

  it('makes one payment for a double tap, and one link for a retry', async () => {
    const { call, slugOf } = await setup()
    const a = await call('POST', '/v1/links', { title: 'Cake', amount: '20' }, 'same')
    const b = await call('POST', '/v1/links', { title: 'Cake', amount: '20' }, 'same')
    expect(b.body.id).toBe(a.body.id)
    const other = await call('POST', '/v1/links', { title: 'Cake', amount: '21' }, 'same')
    expect(other.status).toBe(409)
    const pay = `/v1/l/${slugOf(a.body)}/pay`
    const [x, y] = await Promise.all([
      call('POST', pay, { name: 'Ama' }, 'tap'),
      call('POST', pay, { name: 'Ama' }, 'tap'),
    ])
    expect(x.body.checkout).toBe(y.body.checkout)
  })

  it('stops one visitor opening payments without end', async () => {
    const { call, slugOf } = await setup()
    const { body: link } = await call('POST', '/v1/links', { title: 'Cake', amount: '20' })
    const pay = `/v1/l/${slugOf(link)}/pay`
    for (let i = 0; i < 30; i++) await call('POST', pay, { name: 'A' })
    expect((await call('POST', pay, { name: 'A' })).status).toBe(429)
  })
})
