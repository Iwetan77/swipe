import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { dayaFits } from '../src/daya-client.js'
import { nairaPayments, paymentIntents } from '../src/db/index.js'
import { dayaNaira, nairaState } from '../src/naira/daya.js'
import { practiceNaira } from '../src/naira/practice.js'
import { micros, type NairaProvider, naira, nairaFor } from '../src/naira/provider.js'
import { startNairaWorker } from '../src/naira/worker.js'
import { dayaWebhookRoutes } from '../src/routes/cash-outs.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const START = Date.UTC(2027, 0, 15, 10, 0)

type Naira = {
  id: string
  status: string
  live: boolean
  ngn: string
  bank: { account_number: string }
  problem: string | null
  settle_tx: string | null
}

async function setup(opts: { chain?: Partial<ChainPort>; provider?: NairaProvider | null } = {}) {
  const { chain, calls } = fakeChain(opts.chain)
  const clock = { now: START }
  const now = () => clock.now
  const provider = opts.provider === undefined ? practiceNaira(now) : opts.provider
  const deps = { ...testDeps(chain, now), naira: provider }
  const app = createApp(deps)
  const send = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  const reg = (await (await send('/v1/businesses', { name: 'Ada', account: ACCOUNT })).json()) as {
    api_key: string
  }
  const auth = { authorization: `Bearer ${reg.api_key}` }
  await send('/v1/business/activate', { rule_id: 1 }, auth)
  const charge = async (amount = '10', key = `k${Math.random()}`) =>
    (await (
      await send('/v1/payment_intents', { amount }, { ...auth, 'idempotency-key': key })
    ).json()) as { id: string }
  const open = async (id: string) =>
    (await send(`/v1/checkout/${id}/naira`)).json() as Promise<Naira>
  const get = async (id: string) => (await (await app.request(`/v1/naira/${id}`)).json()) as Naira
  const worker = startNairaWorker(deps, provider, { intervalMs: 1e9, askEveryMs: 0 })
  const paidBy = () => calls.filter((c) => c.fn === 'settleInvoice')
  return { deps, app, send, auth, charge, open, get, worker, clock, calls, paidBy }
}

describe('naira amounts', () => {
  it('always leaves the bank enough to cover the charge, and asks for whole naira', () => {
    const rate = micros('1553.27') as bigint
    const cap = micros('100') as bigint
    for (const units of [1n, 1_000_000n, 12_500_000n, 450_000_000n, 2_000_000_000n, 99_999_999n]) {
      const { pay, fee } = nairaFor(units, rate, 10_000n, cap)
      const needed = (units * rate + 9_999_999n) / 10_000_000n
      expect(pay % 1_000_000n).toBe(0n)
      expect(pay - fee >= needed).toBe(true)
      expect(fee <= cap).toBe(true)
      // Not a naira more than it takes.
      const less = pay - 1_000_000n
      const share = (less * 10_000n + 999_999n) / 1_000_000n
      expect(less - (share < cap ? share : cap) < needed).toBe(true)
    }
  })

  it('reads and writes naira exactly', () => {
    expect(micros('50000.50')).toBe(50_000_500_000n)
    expect(micros(1545.5)).toBe(1_545_500_000n)
    expect(micros('nope')).toBeNull()
    expect(naira(50_000_500_000n)).toBe('50000.50')
  })
})

describe('paying a charge in naira', () => {
  it('opens one account per charge, then pays the business in dollars exactly once', async () => {
    const s = await setup()
    const intent = await s.charge()
    const n = await s.open(intent.id)
    expect(n).toMatchObject({ status: 'waiting', live: false, ngn: '15600.00' })
    expect(n.bank.account_number).toMatch(/^0000\d{6}$/)
    expect((await s.open(intent.id)).id).toBe(n.id)

    await s.worker.tick()
    expect(s.paidBy()).toHaveLength(0)

    expect((await s.send(`/v1/naira/${n.id}/simulate`)).status).toBe(200)
    await s.worker.tick()
    await s.worker.tick()
    expect(await s.get(n.id)).toMatchObject({ status: 'settled', settle_tx: 'h-settle' })
    expect(s.paidBy()).toHaveLength(1)
    expect(s.paidBy()[0]?.args[0]).toMatchObject({ merchant: ACCOUNT, amount: 100_000_000n })
    // Tapping "I've sent it" again changes nothing.
    expect(((await (await s.send(`/v1/naira/${n.id}/simulate`)).json()) as Naira).status).toBe(
      'settled',
    )
  })

  it('tries again when paying the business fails, and says so when the charge was already closed', async () => {
    let tries = 0
    const s = await setup({
      chain: {
        settleInvoice: async () => {
          if (++tries === 1) throw new Error('the network is busy')
          return { paid: false, reason: 'already paid another way' }
        },
      },
    })
    const n = await s.open((await s.charge()).id)
    await s.send(`/v1/naira/${n.id}/simulate`)
    await s.worker.tick()
    expect((await s.get(n.id)).status).toBe('settling')
    await s.worker.tick()
    expect(await s.get(n.id)).toMatchObject({
      status: 'returning',
      problem: 'already paid another way',
    })
  })

  it('refuses closed, closing and oversized charges, and says when naira is off', async () => {
    const s = await setup()
    const intent = await s.charge()
    s.clock.now += 27 * 60_000
    expect((await s.send(`/v1/checkout/${intent.id}/naira`)).status).toBe(409)
    s.clock.now += 10 * 60_000
    expect((await s.send(`/v1/checkout/${intent.id}/naira`)).status).toBe(409)
    expect((await s.send(`/v1/checkout/${(await s.charge('201')).id}/naira`)).status).toBe(422)
    expect((await s.send('/v1/checkout/pi_nope/naira')).status).toBe(404)

    const off = await setup({ provider: null })
    const charge = await off.charge()
    expect((await off.send(`/v1/checkout/${charge.id}/naira`)).status).toBe(503)
    const view = (await (await off.app.request(`/v1/checkout/${charge.id}`)).json()) as {
      naira: boolean
    }
    expect(view.naira).toBe(false)
  })

  it('has only so much practice naira a day', async () => {
    const s = await setup()
    for (let i = 0; i < 10; i++) {
      const n = await s.open((await s.charge('200')).id)
      expect((await s.send(`/v1/naira/${n.id}/simulate`)).status).toBe(200)
    }
    const n = await s.open((await s.charge('1')).id)
    expect((await s.send(`/v1/naira/${n.id}/simulate`)).status).toBe(429)
  })

  it('never lets anyone claim a real transfer was sent', async () => {
    const real: NairaProvider = { ...practiceNaira(() => START), live: true }
    const s = await setup({ provider: real })
    const n = await s.open((await s.charge()).id)
    expect((await s.send(`/v1/naira/${n.id}/simulate`)).status).toBe(404)
    await s.worker.tick()
    expect((await s.get(n.id)).status).toBe('waiting')
    expect(s.paidBy()).toHaveLength(0)
  })

  it('tells the business what the customer paid in naira', async () => {
    const s = await setup()
    const intent = await s.charge()
    const n = await s.open(intent.id)
    await s.send(`/v1/naira/${n.id}/simulate`)
    await s.worker.tick()
    const got = await (
      await s.app.request(`/v1/payment_intents/${intent.id}`, { headers: s.auth })
    ).json()
    expect(got).toMatchObject({ naira: { ngn: '15600.00', live: false, status: 'settled' } })
  })
})

describe('Daya, naira in', () => {
  const cfg = {
    url: 'https://api.sandbox.daya.co',
    apiKey: 'daya_sk_test_x',
    customerId: 'cus_1',
    settlementAddress: '0xswipe',
    settlementChain: 'ETHEREUM',
  }
  const account = (status: string) => ({
    object: 'funding_account',
    id: 'fa_1',
    status,
    amount: '15651.50',
    instructions: [
      {
        type: 'NGN_VIRTUAL_ACCOUNT',
        status,
        bank_name: 'Wema Bank',
        account_number: '1234567890',
        account_name: 'SWIPE/ADA',
      },
    ],
  })
  function fakeDaya(answers: Record<string, unknown[]>, overrides: Partial<typeof cfg> = {}) {
    const sent: { key: string; path: string; body: unknown; headers: Record<string, string> }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      const path = url.replace(cfg.url, '')
      const key = `${init.method} ${path.split('?')[0]}`
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      sent.push({ key, path, body, headers: init.headers as Record<string, string> })
      const list = answers[key]
      const a = list && list.length > 1 ? list.shift() : list?.[0]
      return a === undefined
        ? Response.json({ error: { message: 'nope' } }, { status: 404 })
        : Response.json(a)
    }) as typeof fetch
    const provider = dayaNaira(
      { ...cfg, ...overrides },
      { fetcher, now: () => START, wait: async () => {} },
    )
    return { provider, sent }
  }
  const rate = {
    rate_id: 'rate_1',
    rate: '1550',
    expires_at: new Date(START + 30 * 60_000).toISOString(),
    min_deposit_ngn: '1000',
  }
  const fees = {
    ngn: { deposit_fee_percent: '1', deposit_fee_cap: { amount: '100', currency: 'NGN' } },
  }

  it('opens a one-time bank account for the exact naira, and waits until it is ready', async () => {
    const { provider, sent } = fakeDaya({
      'GET /v1/rates': [{ data: rate }],
      'GET /v1/fees': [fees],
      'POST /v1/funding-accounts': [account('PENDING')],
      'GET /v1/funding-accounts/fa_1': [account('PENDING'), account('ACTIVE')],
    })
    const got = await provider.open({ units: 100_000_000n, idempotencyKey: 'naira:pi_1:0' })
    expect(got).toMatchObject({
      ref: 'fa_1',
      bankName: 'Wema Bank',
      accountNumber: '1234567890',
      // Daya's own amount, with the kobo it added.
      ngn: '15651.50',
    })
    const create = sent.find((x) => x.key === 'POST /v1/funding-accounts')
    expect(create?.headers['X-Idempotency-Key']).toBe('naira:pi_1:0')
    expect(create?.body).toEqual({
      type: 'TEMPORARY',
      rail: 'NGN_VIRTUAL_ACCOUNT',
      customer: { customer_id: 'cus_1' },
      currency: 'NGN',
      amount: 15600,
      settlement_destination: {
        type: 'ONCHAIN',
        rate_id: 'rate_1',
        destination_asset: 'USDC',
        destination_chain: 'ETHEREUM',
        destination_address: '0xswipe',
      },
    })
  })

  it('refuses a charge under the smallest transfer, and an account that never opens', async () => {
    const base = { 'GET /v1/rates': [rate], 'GET /v1/fees': [fees] }
    await expect(
      fakeDaya(base).provider.open({ units: 1_000_000n, idempotencyKey: 'a' }),
    ).rejects.toThrow(/smallest naira payment is ₦1000/)
    const { provider } = fakeDaya({
      ...base,
      'POST /v1/funding-accounts': [account('PENDING')],
      'GET /v1/funding-accounts/fa_1': [account('PENDING')],
    })
    await expect(provider.open({ units: 100_000_000n, idempotencyKey: 'b' })).rejects.toThrow(
      /could not open an account/,
    )
  })

  it('calls naira final only when the deposit and its settlement both are', () => {
    expect(nairaState(undefined)).toBe('waiting')
    expect(nairaState({ status: 'RECEIVED' })).toBe('received')
    expect(nairaState({ status: 'COMPLETED', settlement_status: 'PENDING' })).toBe('received')
    expect(nairaState({ status: 'COMPLETED', settlement_status: 'COMPLETED' })).toBe('completed')
    expect(nairaState({ status: 'COMPLETED' })).toBe('completed')
    expect(nairaState({ status: 'COMPLETED', settlement_status: 'REVERSED' })).toBe('failed')
    expect(nairaState({ status: 'REQUIRES_REVIEW' })).toBe('review')
  })

  it('finds its own deposit among others', async () => {
    const { provider, sent } = fakeDaya({
      'GET /v1/deposits': [
        {
          data: [
            { funding_account_id: 'fa_other', status: 'COMPLETED' },
            { funding_account_id: 'fa_1', status: 'PROCESSING' },
          ],
        },
      ],
    })
    expect(await provider.state('fa_1', START)).toBe('received')
    expect(sent[0]?.path).toContain('type=NGN_DEPOSIT')
  })

  it('pretends only in the sandbox', async () => {
    const sandbox = fakeDaya({ 'POST /v1/sandbox/deposits': [{ deposit_id: 'd1' }] })
    expect(await sandbox.provider.simulate?.('fa_1')).toBe('received')
    expect(sandbox.sent[0]?.body).toEqual({ funding_account_id: 'fa_1', scenario: 'COMPLETED' })
    expect(fakeDaya({}, { apiKey: 'daya_sk_live_x' }).provider.simulate).toBeUndefined()
  })

  it('keeps real naira off testnet and pretend naira off mainnet', () => {
    const at = (apiKey: string) => ({ url: cfg.url, apiKey })
    expect(dayaFits(at('daya_sk_test_x'), false)).toBe(true)
    expect(dayaFits(at('daya_sk_live_x'), false)).toBe(false)
    expect(dayaFits(at('daya_sk_live_x'), true)).toBe(true)
    expect(dayaFits(at('daya_sk_test_x'), true)).toBe(false)
    expect(dayaFits(at(''), false)).toBe(false)
  })

  it('pays the charge when the signed webhook says the naira is final', async () => {
    const provider: NairaProvider = {
      ...practiceNaira(() => START),
      name: 'daya',
      live: true,
      state: async () => 'waiting',
    }
    const s = await setup({ provider })
    const n = await s.open((await s.charge()).id)
    const [row] = await s.deps.db.select().from(nairaPayments).where(eq(nairaPayments.id, n.id))
    const secret = 'whsec'
    const hook = dayaWebhookRoutes(s.deps, secret)
    const tell = (id: string, status: string, sign = true) => {
      const raw = JSON.stringify({
        id,
        event: `deposit.${status.toLowerCase()}`,
        data: { id: 'd1', funding_account_id: row?.ref, status },
      })
      const signature = createHmac('sha256', secret).update(raw).digest('hex')
      return hook.request('/v1/webhooks/daya', {
        method: 'POST',
        body: raw,
        headers: { 'x-daya-signature': sign ? signature : 'forged' },
      })
    }
    expect((await tell('e1', 'COMPLETED', false)).status).toBe(401)
    await tell('e2', 'PROCESSING')
    expect((await s.get(n.id)).status).toBe('received')
    await tell('e3', 'COMPLETED')
    // A late "processing" does not undo it.
    await tell('e4', 'PROCESSING')
    await s.worker.tick()
    expect((await s.get(n.id)).status).toBe('settled')
    expect(s.paidBy()).toHaveLength(1)
  })

  it('stops waiting an hour after the account closes', async () => {
    let state: 'waiting' | 'completed' = 'waiting'
    const provider: NairaProvider = { ...practiceNaira(() => START), state: async () => state }
    const s = await setup({ provider })
    const intent = await s.charge()
    const n = await s.open(intent.id)
    s.clock.now += 3 * 60 * 60_000
    await s.worker.tick()
    expect((await s.get(n.id)).status).toBe('expired')
    state = 'completed'
    await s.worker.tick()
    expect((await s.get(n.id)).status).toBe('expired')
    const [row] = await s.deps.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, intent.id))
    expect(row?.status).toBe('requires_payment')
  })
})
