import { StrKey } from '@stellar/stellar-sdk'
import { ChainRejected, type PayoutLineResult } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { parseCsv } from '../src/routes/payouts.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const ADA = 'GCHMZERTIRENWY5X27ZUD4EJOSZRMGGS5C52DIJYWMT4U3ZZW66AM6DT'
const BAYO = 'GBFQ7DZXAOMFYDZHL5QIMS4ZQ7KSWGNPE2SYERKSXL2VREIL4OKF7E64'
const TX = 'a'.repeat(64)

type Payout = {
  id: string
  batch: number
  status: string
  amount: string
  line_count: number
  paid_count: number
  paid_amount: string
  failed_count: number
  lines: { to: string; label: string | null; amount: string; result: string | null }[]
}

async function setup(
  results: { lines: PayoutLineResult[] } | null = null,
  code: string | null = null,
  more: { chain?: Partial<ChainPort>; now?: () => number } = {},
) {
  const chain = fakeChain({
    contractWasm: async () => code,
    readPayoutResults: async () => (results ? { ledger: 9, ...results } : null),
    ...more.chain,
  })
  const app = createApp(testDeps(chain.chain, more.now))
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
  return { call, post, calls: chain.calls }
}

const CSV = `address,amount,name
${ADA},12.50,Ada (December)
${BAYO},"$1,000.00","Bayo, driver"
`

describe('payouts', () => {
  it('reads a CSV with a header, quotes and dollar signs', () => {
    expect(parseCsv(CSV)).toEqual([
      { row: 1, cells: ['address', 'amount', 'name'] },
      { row: 2, cells: [ADA, '12.50', 'Ada (December)'] },
      { row: 3, cells: [BAYO, '$1,000.00', 'Bayo, driver'] },
    ])
  })

  it('makes a draft from a CSV, numbering batches per business', async () => {
    const { post } = await setup()
    const res = await post('/v1/payouts', { csv: CSV, name: 'December pay' })
    expect(res.status).toBe(201)
    const p = (await res.json()) as Payout
    expect(p).toMatchObject({ batch: 1, status: 'draft', amount: '1012.5', line_count: 2 })
    expect(p.lines.map((l) => [l.to, l.amount, l.label])).toEqual([
      [ADA, '12.5', 'Ada (December)'],
      [BAYO, '1000', 'Bayo, driver'],
    ])
    const second = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    expect(second.batch).toBe(2)
  })

  it('says what is wrong with each bad row, and makes nothing', async () => {
    const { post, call } = await setup()
    const res = await post('/v1/payouts', {
      csv: `${ADA},12.50\nnot-an-address,3\n${BAYO},zero\n${ACCOUNT},1`,
    })
    expect(res.status).toBe(422)
    const { error } = (await res.json()) as { error: { message: string } }
    expect(error.message).toContain('Row 2: "not-an-address" is not a Stellar address.')
    expect(error.message).toContain('Row 3: "zero" is not an amount')
    expect(error.message).toContain("Row 4: that is this business's own account.")
    const list = (await (await call('/v1/payouts')).json()) as { data: unknown[] }
    expect(list.data).toHaveLength(0)
  })

  it('never pays an amount that could mean two things', async () => {
    const { post } = await setup()
    for (const row of [`${ADA},"12,50"`, `${ADA},12,50`, `${ADA},1,200.00`, `${ADA};1.200,00`]) {
      const res = await post('/v1/payouts', { csv: row })
      expect(res.status, row).toBe(422)
      expect(JSON.stringify(await res.json())).toContain('is not an amount like 12.50')
    }
    const numbered = await post('/v1/payouts', { csv: `address,amount,no\n${ADA},12,1042` })
    expect(((await numbered.json()) as Payout).amount).toBe('12')
  })

  it('refuses more people than one batch can pay', async () => {
    const { post } = await setup()
    const lines = Array.from({ length: 61 }, () => ({ to: ADA, amount: '1' }))
    expect((await post('/v1/payouts', { lines })).status).toBe(400)
  })

  it('replays the same Idempotency-Key, refuses it for a different payout', async () => {
    const { post } = await setup()
    const a = (await (
      await post('/v1/payouts', { csv: CSV }, { 'idempotency-key': 'k' })
    ).json()) as Payout
    const again = await post('/v1/payouts', { csv: CSV }, { 'idempotency-key': 'k' })
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(((await again.json()) as Payout).id).toBe(a.id)
    const other = await post('/v1/payouts', { csv: `${ADA},1` }, { 'idempotency-key': 'k' })
    expect(other.status).toBe(409)
  })

  it('prepares one call for the whole batch, for the owner to sign', async () => {
    const { post, calls } = await setup()
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    const prep = await post(`/v1/payouts/${p.id}/prepare`, {})
    expect(await prep.json()).toEqual({ func: 'BBBB', auth: [], latest_ledger: 100 })
    const [account, batch, , lines] = calls.find((c) => c.fn === 'preparePayout')?.args ?? []
    expect([account, batch]).toEqual([ACCOUNT, 1n])
    expect(lines).toEqual([
      { to: ADA, amount: 125_000_000n, reference: 0n },
      { to: BAYO, amount: 10_000_000_000n, reference: 1n },
    ])
  })

  it('will not pay a contract address where there is no account', async () => {
    const NOWHERE = StrKey.encodeContract(Buffer.alloc(32, 9))
    const csv = `${ADA},1\n${NOWHERE},2`
    const lost = await setup()
    const p = (await (await lost.post('/v1/payouts', { csv })).json()) as Payout
    const res = await lost.post(`/v1/payouts/${p.id}/prepare`, {})
    expect(res.status).toBe(422)
    expect(JSON.stringify(await res.json())).toContain('line 2')
    expect(lost.calls.some((c) => c.fn === 'preparePayout')).toBe(false)
    const there = await setup(null, 'some-wallet')
    const q = (await (await there.post('/v1/payouts', { csv })).json()) as Payout
    expect((await there.post(`/v1/payouts/${q.id}/prepare`, {})).status).toBe(200)
  })

  it('records which lines were paid from the chain, and will not prepare it again', async () => {
    const { post, call } = await setup({
      lines: [
        { index: 0, to: ADA, amount: 125_000_000n, reference: 0n, paid: true },
        { index: 1, to: BAYO, amount: 10_000_000_000n, reference: 1n, paid: false },
      ],
    })
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    const sent = (await (await post(`/v1/payouts/${p.id}/sent`, { tx: TX })).json()) as Payout
    expect(sent).toMatchObject({
      status: 'settled',
      paid_count: 1,
      paid_amount: '12.5',
      failed_count: 1,
    })
    expect(sent.lines.map((l) => l.result)).toEqual(['paid', 'failed'])
    expect((await post(`/v1/payouts/${p.id}/prepare`, {})).status).toBe(409)
    const got = (await (await call(`/v1/payouts/${p.id}`)).json()) as Payout
    expect(got.status).toBe('settled')
  })

  const BOTH = {
    lines: [
      { index: 0, to: ADA, amount: 125_000_000n, reference: 0n, paid: true },
      { index: 1, to: BAYO, amount: 10_000_000_000n, reference: 1n, paid: true },
    ],
  }

  it('finds a payout that went out though nobody said so', async () => {
    let ran = false
    const { post, call } = await setup(BOTH, null, {
      chain: { findPayout: async () => (ran ? { hash: TX } : null) },
    })
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    await post(`/v1/payouts/${p.id}/prepare`, {})
    const get = async () => (await (await call(`/v1/payouts/${p.id}`)).json()) as Payout
    expect((await get()).status).toBe('draft')
    ran = true
    expect(await get()).toMatchObject({ status: 'settled', paid_count: 2 })
  })

  it('says so when a payout already went out, and never gives it to be signed again', async () => {
    const { post, call } = await setup(BOTH, null, {
      chain: {
        findPayout: async () => ({ hash: TX }),
        preparePayout: async () => {
          throw new ChainRejected('HostError: Error(Contract, #1)')
        },
      },
    })
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    const res = await post(`/v1/payouts/${p.id}/prepare`, {})
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).toContain('already went out')
    const got = (await (await call(`/v1/payouts/${p.id}`)).json()) as Payout
    expect(got.status).toBe('settled')
  })

  it('goes back to draft once a sent payout can no longer land', async () => {
    const clock = { now: Date.UTC(2027, 0, 15) }
    const { post, call } = await setup(null, null, { now: () => clock.now })
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    await post(`/v1/payouts/${p.id}/sent`, { tx: TX })
    const status = async () => ((await (await call(`/v1/payouts/${p.id}`)).json()) as Payout).status
    clock.now += 5 * 60_000
    expect(await status()).toBe('sent')
    clock.now += 6 * 60_000
    expect(await status()).toBe('draft')
  })

  it('goes back to draft when the transaction paid nobody in this batch', async () => {
    const { post } = await setup({ lines: [] })
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    const sent = (await (await post(`/v1/payouts/${p.id}/sent`, { tx: TX })).json()) as Payout
    expect(sent.status).toBe('draft')
  })

  it('stays sent while the transaction is not on the chain yet', async () => {
    const { post } = await setup(null)
    const p = (await (await post('/v1/payouts', { csv: CSV })).json()) as Payout
    const sent = (await (await post(`/v1/payouts/${p.id}/sent`, { tx: TX })).json()) as Payout
    expect(sent.status).toBe('sent')
  })
})
