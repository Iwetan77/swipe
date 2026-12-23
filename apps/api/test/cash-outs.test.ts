import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { businesses, cashOuts } from '../src/db/index.js'
import { onError } from '../src/errors.js'
import { sha256 } from '../src/ids.js'
import { dayaOffRamp, dayaState } from '../src/offramp/daya.js'
import { sandboxOffRamp } from '../src/offramp/sandbox.js'
import { cashOutRoutes, dayaSigned, dayaWebhookRoutes } from '../src/routes/cash-outs.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const START = 1_800_000_000_000

async function setup() {
  const clock = { now: START }
  const deps = testDeps(fakeChain().chain, () => clock.now)
  deps.offramp = sandboxOffRamp(() => clock.now)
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
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    call(path, { method: 'POST', body: JSON.stringify(body), headers })
  return { call, post, clock, deps }
}

type CashOut = { id: string; state: string; ngn: string; live: boolean; account_number: string }

describe('cash-outs (sandbox)', () => {
  it('names the account holder before any money moves', async () => {
    const { post } = await setup()
    const res = await post('/v1/cash_outs/resolve', {
      bank_code: '058',
      account_number: '0123456789',
    })
    expect(await res.json()).toEqual({
      bank: { code: '058', name: 'Guaranty Trust Bank' },
      account_name: 'EXAMPLE NAME 6789',
    })
    const bad = await post('/v1/cash_outs/resolve', { bank_code: '058', account_number: '123' })
    expect(bad.status).toBe(400)
  })

  it('quotes naira after the 1% fee, capped at ₦100, and says it is not live', async () => {
    const { post } = await setup()
    const q = (await (await post('/v1/cash_outs/quote', { amount: '10' })).json()) as {
      ngn: string
      fee_ngn: string
      live: boolean
    }
    expect(q).toMatchObject({ ngn: '15400.00', fee_ngn: '100.00', live: false })
    const small = (await (await post('/v1/cash_outs/quote', { amount: '1' })).json()) as {
      ngn: string
    }
    expect(small.ngn).toBe('1534.50')
    expect((await post('/v1/cash_outs/quote', { amount: '0.05' })).status).toBe(422)
  })

  it('starts once per Idempotency-Key and reports paid when the provider says so', async () => {
    const { post, call, clock } = await setup()
    const body = { amount: '10', bank_code: '044', account_number: '0690000031' }
    const res = await post('/v1/cash_outs', body, { 'idempotency-key': 'c1' })
    expect(res.status).toBe(201)
    const co = (await res.json()) as CashOut
    expect(co).toMatchObject({ state: 'processing', live: false, account_number: '••••••0031' })
    const again = await post('/v1/cash_outs', body, { 'idempotency-key': 'c1' })
    expect(((await again.json()) as CashOut).id).toBe(co.id)
    clock.now += 61_000
    const got = (await (await call(`/v1/cash_outs/${co.id}`)).json()) as CashOut
    expect(got.state).toBe('paid')
    expect((await post('/v1/cash_outs', body)).status).toBe(400)
  })
})

describe('cash-outs where they are not available', () => {
  it('refuses every step instead of showing an example next to real money', async () => {
    const { deps } = await setup()
    const [b] = await deps.db.select().from(businesses)
    const key = 'sk_live_x'
    await deps.db.update(businesses).set({ apiKeyHash: sha256(key) })
    expect(b).toBeDefined()
    const app = cashOutRoutes(deps, sandboxOffRamp(deps.now), false)
    app.onError(onError)
    const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' }
    for (const path of ['/v1/cash_outs', '/v1/cash_outs/quote', '/v1/cash_outs/resolve']) {
      const res = await app.request(path, { method: 'POST', headers, body: '{"amount":"5"}' })
      expect(res.status, path).toBe(503)
    }
    const provider = await app.request('/v1/cash_outs/provider', { headers })
    expect(await provider.json()).toMatchObject({ available: false })
  })
})

describe('Daya adapter', () => {
  const cfg = {
    url: 'https://api.sandbox.daya.co',
    apiKey: 'daya_sk_test_x',
    customerId: 'cus_1',
    chain: 'ETHEREUM',
  }

  function fakeDaya(answers: Record<string, unknown>) {
    const sent: { method: string; path: string; headers: Record<string, string>; body: unknown }[] =
      []
    const fetcher = (async (url: string, init: RequestInit) => {
      const path = url.replace(cfg.url, '')
      sent.push({
        method: init.method ?? 'GET',
        path,
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      })
      const key = `${init.method} ${path.split('?')[0]}`
      const a = answers[key]
      if (a === undefined) return new Response('{"error":{"message":"nope"}}', { status: 404 })
      return new Response(JSON.stringify(a), { status: 200 })
    }) as typeof fetch
    return { provider: dayaOffRamp(cfg, fetcher), sent }
  }

  it('creates a funding account that pays out to the bank, with the held rate', async () => {
    const { provider, sent } = fakeDaya({
      'GET /v1/rates': { rate_id: 'rate_1' },
      'POST /v1/funding-accounts': {
        object: 'funding_account',
        id: 'fa_1',
        instructions: [{ type: 'CRYPTO_ADDRESS', address: '0xabc', chain: 'ETHEREUM' }],
      },
    })
    const started = await provider.start({
      usdc: '10',
      bankCode: '044',
      accountNumber: '0690000031',
      idempotencyKey: 'biz:k',
    })
    expect(started).toEqual({
      ref: 'fa_1',
      deposit_address: '0xabc',
      deposit_chain: 'ETHEREUM',
      state: 'awaiting_deposit',
    })
    expect(sent[0]?.path).toBe('/v1/rates?from=NGN&to=USDC&side=SELL')
    const create = sent[1]
    expect(create?.headers['X-Api-Key']).toBe('daya_sk_test_x')
    expect(create?.headers['X-Idempotency-Key']).toBe('biz:k')
    expect(create?.body).toEqual({
      type: 'TEMPORARY',
      rail: 'CRYPTO_ADDRESS',
      customer: { customer_id: 'cus_1' },
      asset: 'USDC',
      chain: 'ETHEREUM',
      settlement_destination: {
        type: 'NGN_PAYOUT',
        rate_id: 'rate_1',
        destination_bank: { account_number: '0690000031', bank_code: '044' },
      },
    })
    expect(provider.live).toBe(false)
  })

  it('reads banks from the data wrapper and quotes from the bare object', async () => {
    const { provider } = fakeDaya({
      'GET /v1/banks': { data: [{ code: '044', name: 'Access Bank' }] },
      'POST /v1/quotes': {
        destination_amount: '15000.00',
        rate: '1510.00',
        fees: [
          { type: 'BANK_PAYOUT', amount: '100.00', currency: 'NGN' },
          { type: 'DEVELOPER', amount: '0.10', currency: 'USD' },
        ],
        expires_at: '2027-01-15T08:30:00Z',
      },
    })
    expect(await provider.banks()).toEqual([{ code: '044', name: 'Access Bank' }])
    expect(await provider.quote('10')).toMatchObject({ ngn: '15000.00', fee_ngn: '100.00' })
  })

  it("follows this funding account's newest deposit; only COMPLETED is paid", async () => {
    const { provider } = fakeDaya({
      'GET /v1/deposits': {
        data: [
          { id: 'd0', funding_account_id: 'fa_other', status: 'COMPLETED' },
          {
            id: 'd1',
            funding_account_id: 'fa_1',
            status: 'PROCESSING',
            created_at: '2027-01-15T08:00:00Z',
          },
        ],
      },
    })
    expect(await provider.state('fa_1')).toBe('processing')
    expect(await provider.state('fa_2')).toBe('awaiting_deposit')
    expect(['RECEIVED', 'REQUIRES_REVIEW', 'COMPLETED', 'REVERSED'].map(dayaState)).toEqual([
      'processing',
      'processing',
      'paid',
      'failed',
    ])
  })
})

describe('Daya webhooks', () => {
  const secret = 'whsec_daya'
  const sign = (raw: string) => createHmac('sha256', secret).update(raw).digest('hex')

  it('checks the signature', () => {
    expect(dayaSigned('{"a":1}', sign('{"a":1}'), secret)).toBe(true)
    expect(dayaSigned('{"a":2}', sign('{"a":1}'), secret)).toBe(false)
    expect(dayaSigned('{"a":1}', undefined, secret)).toBe(false)
    expect(dayaSigned('{"a":1}', sign('{"a":1}'), '')).toBe(false)
  })

  it('marks a Daya cash-out paid once, on deposit.completed, and ignores forgeries', async () => {
    const { deps } = await setup()
    const [biz] = await deps.db.select().from(businesses)
    await deps.db.insert(cashOuts).values({
      id: 'co_1',
      businessId: biz?.id ?? '',
      provider: 'daya',
      live: false,
      ref: 'fa_1',
      usdc: '10',
      ngn: '15000.00',
      rate: '1510.00',
      feeNgn: '100.00',
      bankCode: '044',
      bankName: 'Access Bank',
      accountNumber: '0690000031',
      accountName: 'ADA',
      state: 'awaiting_deposit',
      depositAddress: '0xabc',
      depositChain: 'ETHEREUM',
      idempotencyKey: 'k',
      createdAt: START,
      updatedAt: START,
    })
    const hook = dayaWebhookRoutes(deps, secret)
    const send = (body: unknown, signed = true) => {
      const raw = JSON.stringify(body)
      return hook.request('/v1/webhooks/daya', {
        method: 'POST',
        body: raw,
        headers: signed ? { 'x-daya-signature': sign(raw) } : {},
      })
    }
    const done = {
      id: 'evt_1',
      event: 'deposit.completed',
      data: { id: 'd1', funding_account_id: 'fa_1', status: 'COMPLETED' },
    }
    expect((await send(done, false)).status).toBe(401)
    expect((await send(done)).status).toBe(200)
    const late = {
      ...done,
      id: 'evt_2',
      event: 'deposit.processing',
      data: { ...done.data, status: 'PROCESSING' },
    }
    await send(late)
    const [row] = await deps.db.select().from(cashOuts)
    expect(row?.state).toBe('paid')
    expect(await (await send(done)).json()).toEqual({ ok: true, duplicate: true })
  })
})
