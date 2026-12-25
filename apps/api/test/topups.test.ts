import { smartAccounts } from '@swipe/chain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { topups } from '../src/db/index.js'
import { practiceNaira } from '../src/naira/practice.js'
import { nearTopups, readCoins, toUnits } from '../src/topup/near.js'
import { practiceTopups } from '../src/topup/practice.js'
import { coinAmount, type TopupProvider, type TopupState } from '../src/topup/provider.js'
import { startTopupWorker } from '../src/topup/worker.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const START = Date.UTC(2027, 0, 15, 10, 0)
const LIST = [
  { assetId: 'a-odd', symbol: 'ZZZ', blockchain: 'eth', decimals: 18, price: 2 },
  { assetId: 'a-sol', symbol: 'SOL', blockchain: 'sol', decimals: 9, price: 60 },
  { assetId: 'a-btc', symbol: 'BTC', blockchain: 'btc', decimals: 8, price: '48000' },
  { assetId: 'a-old', symbol: 'BNB(DEPRECATED)', blockchain: 'bsc', decimals: 18, price: 600 },
  { assetId: 'a-free', symbol: 'NIL', blockchain: 'sol', decimals: 9, price: 0 },
  { assetId: 'a-who', symbol: 'ABC', blockchain: 'unknownchain', decimals: 9, price: 1 },
  {
    assetId: 'x-usdc',
    symbol: 'USDC',
    blockchain: 'stellar',
    decimals: 7,
    price: 1,
    contractAddress: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  },
]
const listed = (async () => Response.json(LIST)) as unknown as typeof fetch

type Topup = {
  id: string
  status: string
  live: boolean
  amount: string
  address: string
  send: string
  credit_tx: string | null
  bank?: { account_number: string }
  ngn?: string
}

function setup(opts: { chain?: Partial<ChainPort>; crypto?: TopupProvider | null } = {}) {
  const { chain, calls } = fakeChain({
    contractWasm: async () => smartAccounts.accountWasmHash,
    ...opts.chain,
  })
  const clock = { now: START }
  const now = () => clock.now
  const naira = practiceNaira(now)
  const crypto = opts.crypto === undefined ? practiceTopups(now, listed) : opts.crypto
  const deps = { ...testDeps(chain, now), naira, topups: crypto }
  const app = createApp(deps)
  const post = (path: string, body: unknown = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  const open = async (body: Record<string, unknown> = {}) =>
    (await (
      await post('/v1/topups', {
        method: 'crypto',
        account: ACCOUNT,
        amount: '10',
        coin: 'a-sol',
        ...body,
      })
    ).json()) as Topup
  const get = async (id: string) => (await (await app.request(`/v1/topups/${id}`)).json()) as Topup
  const worker = startTopupWorker(deps, crypto, naira, { intervalMs: 1e9, askEveryMs: 0 })
  const credits = () => calls.filter((c) => c.fn === 'creditOnce')
  return { deps, app, post, open, get, worker, credits, clock }
}

/** A live service that says whatever the test wants. */
function service(says: { now: TopupState }): TopupProvider {
  return {
    ...practiceTopups(() => START, listed),
    name: 'near',
    live: true,
    state: async () => says.now,
  }
}

describe('choosing a coin', () => {
  it('lists known chains with a price, the most used first', () => {
    expect(readCoins(LIST).map((c) => `${c.symbol} on ${c.chain}`)).toEqual([
      'BTC on Bitcoin',
      'SOL on Solana',
      'ZZZ on Ethereum',
    ])
  })

  it('never asks for less than the dollars are worth, nor for silly digits', () => {
    expect(coinAmount(10, 60, 9)).toBe('0.166667')
    expect(coinAmount(10, 48_000, 8)).toBe('0.00020834')
    expect(coinAmount(10, 1, 6)).toBe('10')
    expect(coinAmount(10, 0.07, 8)).toBe('142.858')
    for (const price of [0.0001, 0.07, 0.9997, 60, 1999.5, 48_000])
      for (const usd of [1, 9.99, 50, 1000])
        expect(Number(coinAmount(usd, price, 8)) * price).toBeGreaterThanOrEqual(usd - 1e-6)
    expect(toUnits('0.166667', 9)).toBe('166667000')
    expect(toUnits('142.858', 2)).toBe('14285')
  })
})

describe('adding money', () => {
  it('opens a one-time address, then credits the account exactly once', async () => {
    const s = setup()
    const t = await s.open()
    expect(t).toMatchObject({ status: 'waiting', live: false, amount: '10', send: '0.166667' })
    expect(t.address).toMatch(/^PRACTICE-SOL-/)
    await s.worker.tick()
    expect(s.credits()).toHaveLength(0)

    expect((await s.post(`/v1/topups/${t.id}/simulate`)).status).toBe(200)
    await s.worker.tick()
    await s.worker.tick()
    expect(await s.get(t.id)).toMatchObject({ status: 'credited', credit_tx: 'h-credit' })
    expect(s.credits()).toHaveLength(1)
    expect(s.credits()[0]?.args.slice(1)).toEqual([ACCOUNT, 100_000_000n])
    await s.post(`/v1/topups/${t.id}/simulate`)
    await s.worker.tick()
    expect(s.credits()).toHaveLength(1)
  })

  it('tries a failed credit again under the same number, so it cannot pay twice', async () => {
    const batches: bigint[] = []
    const s = setup({
      chain: {
        creditOnce: async (batch) => {
          batches.push(batch)
          if (batches.length === 1) throw new Error('the network is busy')
          return { credited: true, hash: null }
        },
      },
    })
    const t = await s.open()
    await s.post(`/v1/topups/${t.id}/simulate`)
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('crediting')
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('credited')
    expect(batches).toHaveLength(2)
    expect(batches[0]).toBe(batches[1])
  })

  it('tries a refused credit again later, under a new number, and never calls it added', async () => {
    const batches: bigint[] = []
    let short = true
    const s = setup({
      chain: {
        creditOnce: async (batch) => {
          const seen = batches.includes(batch)
          batches.push(batch)
          // The first number ran and paid nobody; the contract remembers that.
          if (seen) return { credited: false, hash: null }
          return short ? { credited: false, hash: 'h-refused' } : { credited: true, hash: 'h-paid' }
        },
      },
    })
    const t = await s.open()
    await s.post(`/v1/topups/${t.id}/simulate`)
    await s.worker.tick()
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('crediting')
    expect(batches).toHaveLength(1)
    short = false
    s.clock.now += 61_000
    await s.worker.tick()
    expect(await s.get(t.id)).toMatchObject({ status: 'credited', credit_tx: 'h-paid' })
    expect(new Set(batches).size).toBe(2)
  })

  it('credits what arrived, not what was expected', async () => {
    const says: { now: TopupState } = { now: { state: 'waiting' } }
    const s = setup({ crypto: service(says) })
    const t = await s.open()
    says.now = { state: 'arriving' }
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('arriving')
    says.now = { state: 'arrived', units: 98_700_000n }
    await s.worker.tick()
    await s.worker.tick()
    expect(s.credits()[0]?.args[2]).toBe(98_700_000n)
    expect((await s.get(t.id)).amount).toBe('9.87')
  })

  it('credits nothing for a refund, and lets nobody claim real money was sent', async () => {
    const says: { now: TopupState } = { now: { state: 'waiting' } }
    const s = setup({ crypto: service(says) })
    const t = await s.open()
    expect((await s.post(`/v1/topups/${t.id}/simulate`)).status).toBe(404)
    says.now = { state: 'refunded' }
    await s.worker.tick()
    says.now = { state: 'arrived', units: 100_000_000n }
    await s.worker.tick()
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('refunded')
    expect(s.credits()).toHaveLength(0)
  })

  it('takes naira too', async () => {
    const s = setup()
    const t = await s.open({ method: 'naira', amount: '5' })
    // ₦7,828 would leave ₦7,749.72 after the 1% fee: 28 kobo short of $5.
    expect(t.ngn).toBe('7829.00')
    expect(t.bank?.account_number).toMatch(/^0000\d{6}$/)
    await s.post(`/v1/topups/${t.id}/simulate`)
    await s.worker.tick()
    expect(s.credits()[0]?.args.slice(1)).toEqual([ACCOUNT, 50_000_000n])
  })

  it('refuses odd amounts, unknown coins and accounts that are not Swipe’s', async () => {
    const s = setup()
    const base = { method: 'crypto', account: ACCOUNT, amount: '10', coin: 'a-sol' }
    const status = async (over: object) => (await s.post('/v1/topups', { ...base, ...over })).status
    expect(await status({ amount: '0.50' })).toBe(422)
    expect(await status({ amount: '51' })).toBe(422)
    expect(await status({ amount: 'ten' })).toBe(400)
    expect(await status({ coin: 'a-old' })).toBe(404)
    expect(await status({ account: 'GABC' })).toBe(400)
    const other = setup({ chain: { contractWasm: async () => 'something-else' } })
    expect((await other.post('/v1/topups', base)).status).toBe(404)
    const off = setup({ crypto: null })
    expect((await off.post('/v1/topups', base)).status).toBe(503)
  })

  it('stops looking a day after it closes, and has only so much practice money', async () => {
    const s = setup()
    const t = await s.open()
    s.clock.now += 26 * 60 * 60_000
    await s.worker.tick()
    expect((await s.get(t.id)).status).toBe('expired')
    const [seed] = await s.deps.db.select().from(topups).where(eq(topups.id, t.id))
    expect(seed?.creditTx).toBeNull()
    for (let i = 0; i < 20; i++) {
      const n = await s.open({ amount: '50' })
      expect((await s.post(`/v1/topups/${n.id}/simulate`)).status).toBe(200)
    }
    s.clock.now += 61 * 60_000
    const n = await s.open({ amount: '1' })
    expect((await s.post(`/v1/topups/${n.id}/simulate`)).status).toBe(429)
  })

  it('shows what an account holds', async () => {
    const s = setup()
    const res = await s.app.request(`/v1/accounts/${ACCOUNT}/balance`)
    expect(await res.json()).toMatchObject({ amount: '2.5', units: '25000000' })
  })
})

describe('NEAR Intents', () => {
  function near(answers: Record<string, unknown>, status = 200) {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      const path = url.replace('https://1click.chaindefuser.com/v0', '')
      sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : {} })
      if (path === '/tokens') return Response.json(LIST)
      return Response.json(answers[path.split('?')[0] as string] ?? {}, { status })
    }) as unknown as typeof fetch
    const provider = nearTopups(
      { apiKey: 'k', refundAccount: 'swipe.near', recipient: 'GSWIPE' },
      { fetcher, now: () => START },
    )
    return { provider, sent }
  }
  const ref = { address: 'dep', memo: '77', units: 1n }

  it('asks for USDC on Stellar into Swipe’s own account, refunds included', async () => {
    const { provider, sent } = near({
      '/quote': { quote: { depositAddress: 'So1', amountOut: '99800000', timeEstimate: 37 } },
    })
    const [, sol] = await provider.coins()
    const a = await provider.open({ coin: sol as NonNullable<typeof sol>, usd: 10 })
    expect(a).toMatchObject({ address: 'So1', send: '0.166667', units: 99_800_000n, seconds: 37 })
    expect(sent.at(-1)?.body).toMatchObject({
      dry: false,
      swapType: 'FLEX_INPUT',
      originAsset: 'a-sol',
      destinationAsset: 'x-usdc',
      amount: '166667000',
      recipient: 'GSWIPE',
      refundTo: 'swipe.near',
      refundType: 'INTENTS',
    })
  })

  it('says a coin’s smallest amount in plain words', async () => {
    const { provider } = near(
      { '/quote': { message: 'Temporary swap limits: minimum swap amount is $100' } },
      400,
    )
    const [btc] = await provider.coins()
    await expect(provider.open({ coin: btc as NonNullable<typeof btc>, usd: 10 })).rejects.toThrow(
      'This coin needs at least $100 right now.',
    )
  })

  it('calls money arrived only when the service says how much', async () => {
    const at = (status: string, amountOut?: string) =>
      near({ '/status': { status, swapDetails: { amountOut } } }).provider.state(ref)
    expect(await at('PENDING_DEPOSIT')).toEqual({ state: 'waiting' })
    expect(await at('INCOMPLETE_DEPOSIT')).toEqual({ state: 'waiting' })
    expect(await at('PROCESSING')).toEqual({ state: 'arriving' })
    expect(await at('SUCCESS')).toEqual({ state: 'arriving' })
    expect(await at('SUCCESS', '99800000')).toEqual({ state: 'arrived', units: 99_800_000n })
    expect(await at('REFUNDED')).toEqual({ state: 'refunded' })
  })
})
