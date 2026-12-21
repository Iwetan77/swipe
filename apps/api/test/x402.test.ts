import { Keypair } from '@stellar/stellar-sdk'
import { contracts, x402Network } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { Facilitator } from '../src/routes/x402.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

/** A facilitator that settles whatever it is handed, and remembers what that was. */
function fakeFacilitator(refuse?: string) {
  const settled: string[] = []
  const f: Facilitator = {
    getSupported: () => ({
      kinds: [{ x402Version: 2, scheme: 'exact', network: x402Network }],
      extensions: [],
      signers: {},
    }),
    verify: async () =>
      refuse ? { isValid: false, invalidReason: refuse } : { isValid: true, payer: 'CPAYER' },
    settle: async (_p, r) => {
      settled.push(r.payTo)
      return { success: true, transaction: 'ab'.repeat(32), network: x402Network, payer: 'CPAYER' }
    },
  }
  return { f, settled }
}

async function setup(refuse?: string) {
  const { chain } = fakeChain()
  const published: { type: string; data: unknown }[] = []
  const pokes: number[] = []
  const deps = {
    ...testDeps(chain),
    publish: (_b: string, e: { type: string; data: unknown }) => published.push(e),
    poke: () => pokes.push(1),
  }
  const { f, settled } = fakeFacilitator(refuse)
  const app = createApp(deps, new Map(), () => f)
  await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Bakery', account: ACCOUNT }),
  })
  const send = (path: string, requirements: Record<string, unknown>) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        x402Version: 2,
        paymentPayload: { x402Version: 2, payload: { transaction: 'AAAA' } },
        paymentRequirements: {
          scheme: 'exact',
          network: x402Network,
          asset: contracts.usdc,
          amount: '500000',
          payTo: ACCOUNT,
          maxTimeoutSeconds: 60,
          ...requirements,
        },
      }),
    })
  const mpp = (fields: Record<string, unknown> = {}) =>
    app.request('/v1/mpp/settle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        transaction: 'AAAA',
        amount: '500000',
        currency: contracts.usdc,
        recipient: ACCOUNT,
        ...fields,
      }),
    })
  return { app, send, mpp, settled, published, pokes }
}

describe('x402 facilitator', () => {
  it('settles a payment to a Swipe business and tells its dashboard', async () => {
    const { send, settled, published, pokes } = await setup()
    const res = await send('/x402/facilitator/settle', {})
    expect(res.status).toBe(200)
    expect(((await res.json()) as { success: boolean }).success).toBe(true)
    expect(settled).toEqual([ACCOUNT])
    expect(published).toEqual([
      {
        type: 'payment.x402',
        data: { amount_units: '500000', asset: 'USDC', payer: 'CPAYER', tx: 'ab'.repeat(32) },
      },
    ])
    expect(pokes).toHaveLength(1)
  })

  it('does not sponsor payments to anyone who is not a Swipe business', async () => {
    const { send, settled } = await setup()
    const stranger = Keypair.random().publicKey()
    for (const path of ['/x402/facilitator/verify', '/x402/facilitator/settle']) {
      const res = await send(path, { payTo: stranger })
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
        'not_a_swipe_business',
      )
    }
    expect(settled).toEqual([])
  })

  it('settles USDC and EURC on its own network only', async () => {
    const { send, settled } = await setup()
    const other = await send('/x402/facilitator/settle', { asset: Keypair.random().publicKey() })
    expect(other.status).toBe(400)
    const wrongNet = await send('/x402/facilitator/settle', { network: 'eip155:8453' })
    expect(wrongNet.status).toBe(400)
    const eurc = await send('/x402/facilitator/settle', { asset: contracts.eurc })
    expect(eurc.status).toBe(200)
    expect(settled).toEqual([ACCOUNT])
  })

  it('says what it supports', async () => {
    const { app } = await setup()
    const res = await app.request('/x402/facilitator/supported')
    expect(((await res.json()) as { kinds: { network: string }[] }).kinds[0]?.network).toBe(
      x402Network,
    )
  })
})

describe('MPP charges', () => {
  it('settles a signed transfer to a Swipe business and tells its dashboard', async () => {
    const { mpp, settled, published, pokes } = await setup()
    const res = await mpp()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ reference: 'ab'.repeat(32), payer: 'CPAYER' })
    expect(settled).toEqual([ACCOUNT])
    expect(published).toEqual([
      {
        type: 'payment.mpp',
        data: { amount_units: '500000', asset: 'USDC', payer: 'CPAYER', tx: 'ab'.repeat(32) },
      },
    ])
    expect(pokes).toHaveLength(1)
  })

  it('submits nothing the checks refuse, and says why', async () => {
    const { mpp, settled } = await setup('invalid_exact_stellar_payload_wrong_amount')
    const res = await mpp()
    expect(res.status).toBe(402)
    const body = (await res.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('payment_refused')
    expect(body.error.message).toContain('wrong_amount')
    expect(settled).toEqual([])
  })

  it('settles only to Swipe businesses, in USDC or EURC', async () => {
    const { mpp, settled } = await setup()
    expect((await mpp({ recipient: Keypair.random().publicKey() })).status).toBe(403)
    expect((await mpp({ currency: Keypair.random().publicKey() })).status).toBe(400)
    expect((await mpp({ amount: '-5' })).status).toBe(400)
    expect(settled).toEqual([])
  })
})
