import { Keypair } from '@stellar/stellar-sdk'
import { contracts, x402Network } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { Facilitator } from '../src/routes/x402.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

/** A facilitator that settles whatever it is handed, and remembers what that was. */
function fakeFacilitator() {
  const settled: string[] = []
  const f: Facilitator = {
    getSupported: () => ({
      kinds: [{ x402Version: 2, scheme: 'exact', network: x402Network }],
      extensions: [],
      signers: {},
    }),
    verify: async () => ({ isValid: true, payer: 'CPAYER' }),
    settle: async (_p, r) => {
      settled.push(r.payTo)
      return { success: true, transaction: 'ab'.repeat(32), network: x402Network, payer: 'CPAYER' }
    },
  }
  return { f, settled }
}

async function setup() {
  const { chain } = fakeChain()
  const published: { type: string; data: unknown }[] = []
  const pokes: number[] = []
  const deps = {
    ...testDeps(chain),
    publish: (_b: string, e: { type: string; data: unknown }) => published.push(e),
    poke: () => pokes.push(1),
  }
  const { f, settled } = fakeFacilitator()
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
  return { app, send, settled, published, pokes }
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
