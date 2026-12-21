import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const HOUR = 3_600_000
const START = 1_800_000_000_000 // 15 Jan 2027, 08:00 UTC

async function setup() {
  const { chain, calls } = fakeChain()
  const clock = { now: START }
  const deps = testDeps(chain, () => clock.now)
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
  const anon = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { 'content-type': 'application/json' } })
  await call('/v1/business/activate', { method: 'POST', body: JSON.stringify({ rule_id: 1 }) })
  return { app, deps, calls, call, anon, clock }
}

const BODY = {
  customer: { name: 'Kola Foods', email: 'accounts@kola.example' },
  lines: [
    { description: 'Sourdough, wholesale', quantity: 40, unit_amount: '2.50' },
    { description: 'Delivery', quantity: 1, unit_amount: '7.25' },
  ],
  due_date: '2027-01-29',
  memo: 'Thank you!',
}

type Invoice = {
  id: string
  number: string
  status: string
  amount: string
  amount_units: string
  due_date: string
  payable_until: string
  payment_intent: string
  checkout_url: string
  lines: { amount: string }[]
  pay_links?: { from_name: string; status: string }[]
}

async function makeInvoice(
  call: (p: string, i?: RequestInit) => Response | Promise<Response>,
  key = 'inv-1',
) {
  const res = await call('/v1/invoices', {
    method: 'POST',
    headers: { 'idempotency-key': key },
    body: JSON.stringify(BODY),
  })
  return { res, inv: (await res.json()) as Invoice }
}

describe('invoices', () => {
  it('totals the lines on the server and numbers invoices per business', async () => {
    const { call, calls } = await setup()
    const { res, inv } = await makeInvoice(call)
    expect(res.status).toBe(201)
    expect(inv.number).toBe('INV-0001')
    expect(inv.amount).toBe('107.25')
    expect(inv.lines.map((l) => l.amount)).toEqual(['100', '7.25'])
    expect(inv.status).toBe('open')
    // Payable for 30 days after it falls due, and put in the registry for that long.
    expect(inv.payable_until).toBe('2027-02-28T23:59:59.999Z')
    const created = calls.find((c) => c.fn === 'createInvoice')
    expect(created).toBeDefined()

    const second = await makeInvoice(call, 'inv-2')
    expect(second.inv.number).toBe('INV-0002')
  })

  it('replays the same Idempotency-Key and refuses it for a different invoice', async () => {
    const { call } = await setup()
    const first = await makeInvoice(call)
    const again = await makeInvoice(call)
    expect(again.res.status).toBe(200)
    expect(again.res.headers.get('idempotent-replayed')).toBe('true')
    expect(again.inv.id).toBe(first.inv.id)

    const other = await call('/v1/invoices', {
      method: 'POST',
      headers: { 'idempotency-key': 'inv-1' },
      body: JSON.stringify({ ...BODY, memo: 'different' }),
    })
    expect(other.status).toBe(409)
  })

  it('refuses a due date in the past', async () => {
    const { call } = await setup()
    const res = await call('/v1/invoices', {
      method: 'POST',
      headers: { 'idempotency-key': 'old' },
      body: JSON.stringify({ ...BODY, due_date: '2027-01-14' }),
    })
    expect(res.status).toBe(400)
  })

  it('turns overdue after the due date and lists by status', async () => {
    const { call, clock } = await setup()
    const { inv } = await makeInvoice(call)
    clock.now = Date.parse('2027-01-30T09:00:00Z')
    const got = (await (await call(`/v1/invoices/${inv.id}`)).json()) as Invoice
    expect(got.status).toBe('overdue')
    const list = (await (await call('/v1/invoices?status=overdue')).json()) as { data: Invoice[] }
    expect(list.data.map((d) => d.id)).toEqual([inv.id])
    const open = (await (await call('/v1/invoices?status=open')).json()) as { data: Invoice[] }
    expect(open.data).toEqual([])
  })

  it('shows the invoice on its public checkout, without the customer email', async () => {
    const { call, anon } = await setup()
    const { inv } = await makeInvoice(call)
    const res = await anon(`/v1/checkout/${inv.payment_intent}`)
    const body = (await res.json()) as { invoice: Record<string, unknown> }
    expect(body.invoice).toMatchObject({ number: 'INV-0001', customer_name: 'Kola Foods' })
    expect(JSON.stringify(body)).not.toContain('accounts@kola.example')
  })

  it('cancels an unpaid invoice on the chain first', async () => {
    const { call, calls } = await setup()
    const { inv } = await makeInvoice(call)
    const res = await call(`/v1/invoices/${inv.id}/cancel`, { method: 'POST' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as Invoice).status).toBe('canceled')
    expect(calls.some((c) => c.fn === 'cancelInvoice')).toBe(true)
  })
})

describe('someone-else-pays links', () => {
  it('opens the payment for 24 hours, then stops', async () => {
    const { call, anon, clock } = await setup()
    const { inv } = await makeInvoice(call)
    const made = await anon(`/v1/checkout/${inv.payment_intent}/pay_links`, {
      method: 'POST',
      body: JSON.stringify({ from_name: 'Kola', note: 'Uncle, please cover this one' }),
    })
    expect(made.status).toBe(201)
    const link = (await made.json()) as { id: string; url: string; expires_at: string }
    expect(link.url).toContain(`/p/${link.id}`)
    expect(link.expires_at).toBe(new Date(START + 24 * HOUR).toISOString())

    const open = (await (await anon(`/v1/pay_links/${link.id}`)).json()) as {
      status: string
      checkout: string | null
      from_name: string
      business: { name: string }
    }
    expect(open).toMatchObject({
      status: 'active',
      checkout: inv.payment_intent,
      from_name: 'Kola',
      business: { name: 'Ada Bakery' },
    })

    clock.now = START + 24 * HOUR + 1
    const late = (await (await anon(`/v1/pay_links/${link.id}`)).json()) as {
      status: string
      checkout: string | null
    }
    expect(late).toEqual(expect.objectContaining({ status: 'expired', checkout: null }))

    // The business sees who asked, and that the link has lapsed.
    const detail = (await (await call(`/v1/invoices/${inv.id}`)).json()) as Invoice
    expect(detail.pay_links).toEqual([
      expect.objectContaining({ from_name: 'Kola', status: 'expired' }),
    ])
  })

  it('never outlives the payment it opens', async () => {
    const { call, anon } = await setup()
    const charge = (await (
      await call('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': 'c1' },
        body: JSON.stringify({ amount: '4' }),
      })
    ).json()) as { id: string; expires_at: string }
    const link = (await (
      await anon(`/v1/checkout/${charge.id}/pay_links`, {
        method: 'POST',
        body: JSON.stringify({ from_name: 'Bisi' }),
      })
    ).json()) as { expires_at: string }
    expect(link.expires_at).toBe(charge.expires_at)
  })

  it('is refused for a payment that is closed', async () => {
    const { call, anon } = await setup()
    const { inv } = await makeInvoice(call)
    await call(`/v1/invoices/${inv.id}/cancel`, { method: 'POST' })
    const res = await anon(`/v1/checkout/${inv.payment_intent}/pay_links`, {
      method: 'POST',
      body: JSON.stringify({ from_name: 'Kola' }),
    })
    expect(res.status).toBe(409)
  })
})
