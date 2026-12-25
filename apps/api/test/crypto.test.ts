import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { startCryptoWorker } from '../src/crypto/worker.js'
import { fromUnits, nearTopups } from '../src/topup/near.js'
import { practiceTopups } from '../src/topup/practice.js'
import type { TopupProvider, TopupState } from '../src/topup/provider.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const START = Date.UTC(2027, 0, 15, 10, 0)
const LIST = [
  { assetId: 'a-sol', symbol: 'SOL', blockchain: 'sol', decimals: 9, price: 60 },
  { assetId: 'a-btc', symbol: 'BTC', blockchain: 'btc', decimals: 8, price: '48000' },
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

type Paying = {
  id: string
  status: string
  live: boolean
  send: string
  address: string
  problem: string | null
  settle_tx: string | null
  expires_at: string
}

async function setup(opts: { chain?: Partial<ChainPort>; provider?: TopupProvider | null } = {}) {
  const { chain, calls } = fakeChain(opts.chain)
  const clock = { now: START }
  const now = () => clock.now
  const provider = opts.provider === undefined ? practiceTopups(now, listed) : opts.provider
  const deps = { ...testDeps(chain, now), naira: null, topups: provider }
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
  const charge = async (body: object = { amount: '10' }) =>
    (await (
      await send('/v1/payment_intents', body, { ...auth, 'idempotency-key': `k${Math.random()}` })
    ).json()) as { id: string }
  const ask = (id: string, coin = 'a-sol') => send(`/v1/checkout/${id}/crypto`, { coin })
  const open = async (id: string, coin?: string) => (await (await ask(id, coin)).json()) as Paying
  const get = async (id: string) => (await (await app.request(`/v1/crypto/${id}`)).json()) as Paying
  const worker = startCryptoWorker(deps, provider, { intervalMs: 1e9, askEveryMs: 0 })
  const paidBy = () => calls.filter((c) => c.fn === 'settleInvoice')
  return { app, send, auth, charge, ask, open, get, worker, clock, paidBy }
}

/** A live service that says whatever the test wants. */
const service = (says: { now: TopupState }, seconds = 40): TopupProvider => {
  const practice = practiceTopups(() => START, listed)
  return {
    ...practice,
    name: 'near',
    live: true,
    openExact: async (x) => ({ ...(await practice.openExact(x)), seconds }),
    state: async () => says.now,
  }
}

describe('paying a charge with crypto', () => {
  it('opens an address for the charge, then pays the business the exact dollars once', async () => {
    const s = await setup()
    const intent = await s.charge()
    const p = await s.open(intent.id)
    expect(p).toMatchObject({ status: 'waiting', live: false, send: '0.166667' })
    expect(p.address).toMatch(/^PRACTICE-SOL-/)
    // The same coin again is the same address; another coin gets its own.
    expect((await s.open(intent.id)).id).toBe(p.id)
    expect((await s.open(intent.id, 'a-btc')).id).not.toBe(p.id)

    await s.worker.tick()
    expect(s.paidBy()).toHaveLength(0)
    expect((await s.send(`/v1/crypto/${p.id}/simulate`)).status).toBe(200)
    // Coins on their way: asking for another coin shows these, not a second address.
    expect((await s.open(intent.id, 'a-btc')).id).toBe(p.id)
    await s.worker.tick()
    await s.worker.tick()
    expect(await s.get(p.id)).toMatchObject({ status: 'settled', settle_tx: 'h-settle' })
    expect(s.paidBy()).toHaveLength(1)
    expect(s.paidBy()[0]?.args[0]).toMatchObject({ merchant: ACCOUNT, amount: 100_000_000n })
  })

  it('tells the checkout it can, and the business what was sent', async () => {
    const s = await setup()
    const intent = await s.charge()
    const view = await (await s.app.request(`/v1/checkout/${intent.id}`)).json()
    expect(view).toMatchObject({ crypto: true, naira: false })
    const p = await s.open(intent.id)
    await s.send(`/v1/crypto/${p.id}/simulate`)
    await s.worker.tick()
    const got = await s.app.request(`/v1/payment_intents/${intent.id}`, { headers: s.auth })
    expect(await got.json()).toMatchObject({
      crypto: { status: 'settled', live: false, sent: '0.166667', symbol: 'SOL', chain: 'Solana' },
    })
  })

  it('never pays a business with less than the charge', async () => {
    const says = { now: { state: 'arriving' } as TopupState }
    const s = await setup({ provider: service(says) })
    const p = await s.open((await s.charge()).id)
    await s.worker.tick()
    expect((await s.get(p.id)).status).toBe('arriving')
    says.now = { state: 'arrived', units: 99_999_999n }
    await s.worker.tick()
    await s.worker.tick()
    expect(await s.get(p.id)).toMatchObject({
      status: 'returning',
      problem: 'too little arrived',
    })
    expect(s.paidBy()).toHaveLength(0)
  })

  it('tries again when paying fails, and says so when the charge was already closed', async () => {
    let tries = 0
    const s = await setup({
      provider: service({ now: { state: 'arrived', units: 100_000_000n } }),
      chain: {
        settleInvoice: async () => {
          if (++tries === 1) throw new Error('the network is busy')
          return { paid: false, reason: 'already paid another way' }
        },
      },
    })
    const p = await s.open((await s.charge()).id)
    await s.worker.tick()
    await s.worker.tick()
    expect((await s.get(p.id)).status).toBe('settling')
    await s.worker.tick()
    expect(await s.get(p.id)).toMatchObject({
      status: 'returning',
      problem: 'already paid another way',
    })
  })

  it('sends back a second payment for a charge it already paid', async () => {
    const s = await setup({
      provider: service({ now: { state: 'arrived', units: 100_000_000n } }),
      // The registry sees only that Swipe paid, so it calls a repeat its own earlier one.
      chain: { settleInvoice: async () => ({ paid: true, hash: null }) },
    })
    const intent = await s.charge()
    const first = await s.open(intent.id)
    const second = await s.open(intent.id, 'a-btc')
    await s.worker.tick()
    await s.worker.tick()
    expect((await s.get(first.id)).status).toBe('settled')
    expect(await s.get(second.id)).toMatchObject({
      status: 'returning',
      problem: 'already paid another way',
    })
  })

  it('follows a refund, and gives up a day after the address closes', async () => {
    const says = { now: { state: 'waiting' } as TopupState }
    const s = await setup({ provider: service(says) })
    const lost = await s.open((await s.charge()).id)
    const back = await s.open((await s.charge()).id)
    says.now = { state: 'refunded' }
    await s.worker.tick()
    expect((await s.get(back.id)).status).toBe('refunded')
    says.now = { state: 'waiting' }
    const quiet = await s.open((await s.charge()).id)
    s.clock.now += 26 * 60 * 60_000
    await s.worker.tick()
    expect((await s.get(quiet.id)).status).toBe('expired')
    expect((await s.get(lost.id)).status).toBe('refunded')
    expect(s.paidBy()).toHaveLength(0)
  })

  it('refuses closed, closing, oversized and too slow, and never pretends with real coins', async () => {
    const s = await setup()
    const intent = await s.charge()
    s.clock.now += 21 * 60_000
    expect((await s.ask(intent.id)).status).toBe(409)
    s.clock.now += 10 * 60_000
    expect((await s.ask(intent.id)).status).toBe(409)
    expect((await s.ask((await s.charge({ amount: '201' })).id)).status).toBe(422)
    expect((await s.ask((await s.charge()).id, 'a-none')).status).toBe(404)
    expect((await s.ask('pi_nope')).status).toBe(404)
    expect(
      (await setup({ provider: null }).then(async (o) => o.ask((await o.charge()).id))).status,
    ).toBe(503)

    const slow = await setup({ provider: service({ now: { state: 'waiting' } }, 3600) })
    expect((await slow.ask((await slow.charge()).id)).status).toBe(409)
    const real = await setup({ provider: service({ now: { state: 'waiting' } }) })
    const p = await real.open((await real.charge()).id)
    expect((await real.send(`/v1/crypto/${p.id}/simulate`)).status).toBe(404)
  })

  it('has only so much to pretend with a day', async () => {
    const s = await setup()
    for (let i = 0; i < 10; i++) {
      const p = await s.open((await s.charge({ amount: '200' })).id)
      expect((await s.send(`/v1/crypto/${p.id}/simulate`)).status).toBe(200)
    }
    const p = await s.open((await s.charge()).id)
    expect((await s.send(`/v1/crypto/${p.id}/simulate`)).status).toBe(429)
  })
})

describe('exact dollars from the swap service', () => {
  const near = (quote: object) => {
    const sent: { swapType?: string }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      if (url.endsWith('/tokens')) return Response.json(LIST)
      sent.push(JSON.parse(String(init.body)))
      return Response.json({ quote })
    }) as unknown as typeof fetch
    const cfg = { apiKey: '', refundAccount: 'swipe.near', recipient: 'GSWIPE' }
    return { provider: nearTopups(cfg, { fetcher, now: () => START }), sent }
  }
  const ask = async (provider: TopupProvider) => {
    const coin = (await provider.coins()).find((c) => c.symbol === 'SOL')
    if (!coin) throw new Error('no SOL')
    return provider.openExact({ coin, units: 100_000_000n, until: START + 60_000 })
  }

  it('fixes the dollars and asks the service how much to send', async () => {
    const { provider, sent } = near({
      depositAddress: 'So1',
      amountIn: '168350000',
      amountOut: '100000000',
      timeEstimate: 37,
    })
    expect(await ask(provider)).toEqual({
      address: 'So1',
      memo: null,
      send: '0.16835',
      units: 100_000_000n,
      expiresAt: START + 60_000,
      seconds: 37,
    })
    expect(sent.at(-1)).toMatchObject({
      swapType: 'EXACT_OUTPUT',
      amount: '100000000',
      originAsset: 'a-sol',
      destinationAsset: 'x-usdc',
      recipient: 'GSWIPE',
      deadline: new Date(START + 60_000).toISOString(),
    })
  })

  it('refuses an offer that would fall short, or that doesn’t say what to send', async () => {
    const good = { depositAddress: 'So1', amountIn: '1', amountOut: '100000000' }
    await expect(ask(near({ ...good, amountOut: '99999999' }).provider)).rejects.toThrow(/another/)
    await expect(ask(near({ ...good, amountIn: undefined }).provider)).rejects.toThrow(/another/)
  })

  it('writes whole units as a plain amount', () => {
    expect(fromUnits('168350000', 9)).toBe('0.16835')
    expect(fromUnits('20834', 8)).toBe('0.00020834')
    expect(fromUnits('12000000', 6)).toBe('12')
    expect(fromUnits('5', 0)).toBe('5')
  })
})
