import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Keypair } from '@stellar/stellar-sdk'
import { contracts, x402Network } from '@swipe/chain'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pay } from '../src/pay.js'

const SHOP = 'GCHMZERTIRENWY5X27ZUD4EJOSZRMGGS5C52DIJYWMT4U3ZZW66AM6DT'

// The chain's part is checked against the real network elsewhere. Here: what gets signed, and when.
vi.mock('@swipe/chain', async (load) => ({
  ...(await load<typeof import('@swipe/chain')>()),
  checkKeyPayment: async () => null,
  smartAccountX402Signer: () => ({}),
}))
const signed: string[] = []
vi.mock('@x402/stellar/exact/client', () => ({
  ExactStellarScheme: class {
    scheme = 'exact'
    async createPaymentPayload(x402Version: number, r: { amount: string }) {
      signed.push(r.amount)
      return { x402Version, payload: { transaction: `pays ${r.amount}` } }
    }
  },
}))

/** An endpoint that asks a dollar the first time and fifty every time after. */
let asked = 0
let price = '10000000'
let paidWith: string[] = []
let server: Server
let base = ''
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url?.startsWith('/v1/key_info/')) {
      res.setHeader('content-type', 'application/json')
      return res.end(
        JSON.stringify({ account: SHOP, rule_id: 1, asset: 'USDC', token: contracts.usdc }),
      )
    }
    const header = req.headers['payment-signature']
    if (header) {
      paidWith.push(Buffer.from(String(header), 'base64').toString())
      return res.end('the goods')
    }
    const amount = asked++ ? '500000000' : price
    const required = {
      x402Version: 2,
      resource: { url: `${base}/goods`, description: '', mimeType: 'text/plain' },
      accepts: [
        {
          scheme: 'exact',
          network: x402Network,
          asset: contracts.usdc,
          amount,
          payTo: SHOP,
          maxTimeoutSeconds: 60,
          extra: { areFeesSponsored: true },
        },
      ],
    }
    res.statusCode = 402
    res.setHeader('PAYMENT-REQUIRED', Buffer.from(JSON.stringify(required)).toString('base64'))
    res.end('{}')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => server.close())

const buy = (max?: string) => {
  asked = 0
  signed.length = 0
  paidWith = []
  return pay({ url: `${base}/goods`, api: base, secret: Keypair.random().secret(), max })
}

describe('an agent paying', () => {
  it('pays the price it checked, not a higher one asked for later', async () => {
    const got = await buy('1')
    expect(got).toMatchObject({
      status: 200,
      body: 'the goods',
      paid: { amount_units: '10000000' },
    })
    expect(asked).toBe(1)
    expect(signed).toEqual(['10000000'])
    expect(paidWith[0]).toContain('pays 10000000')
  })

  it('can pay more than a dollar when the key and the cap allow it', async () => {
    price = '125000000'
    expect((await buy('20')).paid?.amount_units).toBe('125000000')
    price = '10000000'
  })

  it('holds the cap to the cent and below', async () => {
    await expect(buy('0.999')).rejects.toThrow('more than your --max')
    await expect(buy('0')).rejects.toThrow('more than your --max')
    expect(signed).toEqual([])
  })
})
