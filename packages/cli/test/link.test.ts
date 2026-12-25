import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Keypair } from '@stellar/stellar-sdk'
import { contracts } from '@swipe/chain'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { swipeLink } from '../src/link.js'
import { pay } from '../src/pay.js'

const SHOP = 'GCHMZERTIRENWY5X27ZUD4EJOSZRMGGS5C52DIJYWMT4U3ZZW66AM6DT'
const BUYER = Keypair.random().publicKey()
const WEB = 'https://swipe.example'

// The chain's part is checked against the real network in scripts/e2e/agent-links.ts.
const sent: { to: string; amount: bigint }[] = []
vi.mock('@swipe/chain', async (load) => ({
  ...(await load<typeof import('@swipe/chain')>()),
  checkKeyPayment: async () => null,
  signKeyPayment: async (p: { to: string; amount: bigint }) => {
    sent.push({ to: p.to, amount: p.amount })
    return { func: { toXdr: () => 'func' }, auth: [{ toXdr: () => 'auth' }] }
  },
}))

let checkout: Record<string, unknown> = {}
let link: Record<string, unknown> = {}
let opened: Record<string, unknown>[] = []
let relay: 'ok' | 'drop' = 'ok'
let server: Server
let base = ''
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => {
      body += d
    })
    req.on('end', () => {
      const json = (v: unknown) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(v))
      }
      if (req.url?.startsWith('/v1/key_info/'))
        return json({
          account: BUYER,
          rule_id: 1,
          asset: 'USDC',
          token: contracts.usdc,
          name: 'Buyer',
          business: 'Bakery',
          web_url: WEB,
        })
      if (req.url === '/v1/relay') {
        checkout.status = 'paid'
        if (relay === 'drop') return req.socket.destroy()
        return json({ hash: 'abc' })
      }
      if (req.url === '/v1/l/tips/pay') {
        opened.push(JSON.parse(body))
        return json({ checkout: 'pi_1' })
      }
      if (req.url === '/v1/l/tips') return json(link)
      return json(checkout)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => server.close())
beforeEach(() => {
  sent.length = 0
  opened = []
  relay = 'ok'
  link = { title: 'Tips', amount: null, asset: 'USDC', business: { name: 'Bloom' } }
  checkout = {
    status: 'requires_payment',
    amount: '2.00',
    amount_units: '20000000',
    asset: 'USDC',
    token: contracts.usdc,
    description: null,
    pay_to: 'the charge',
    paid_tx: null,
    success_url: null,
    business: { name: 'Bloom', account: SHOP },
  }
})

const buy = (path: string, more: { max?: string; amount?: string } = {}) =>
  pay({ url: `${WEB}${path}`, api: base, secret: Keypair.random().secret(), ...more })

describe('knowing a Swipe link', () => {
  it('takes only the pages people pay on, on its own site', () => {
    expect(swipeLink(`${WEB}/pay/pi_1`, WEB)).toEqual({ kind: 'pay', id: 'pi_1' })
    expect(swipeLink(`${WEB}/l/tips-a1/?x=1`, WEB)).toEqual({ kind: 'l', id: 'tips-a1' })
    expect(swipeLink('https://other.example/pay/pi_1', WEB)).toBeNull()
    expect(swipeLink(`${WEB}/pay/pi_1/more`, WEB)).toBeNull()
    expect(swipeLink('not a url', WEB)).toBeNull()
  })
})

describe('an agent paying a Swipe link', () => {
  it('pays the exact price to the address of that charge', async () => {
    const got = await buy('/pay/pi_1')
    expect(sent).toEqual([{ to: 'the charge', amount: 20_000_000n }])
    expect(JSON.parse(got.body)).toMatchObject({ paid: true, to: 'Bloom', amount: '2.00' })
  })

  it.each([
    ['is paid', { status: 'paid' }, 'already paid'],
    ['has closed', { status: 'expired' }, 'closed'],
    ['is in another money', { token: contracts.eurc, asset: 'EURC' }, 'only in USDC'],
    ['pays its own business', { business: { name: 'Bakery', account: BUYER } }, 'belongs to'],
  ])('sends nothing when the charge %s', async (_, change, why) => {
    Object.assign(checkout, change)
    await expect(buy('/pay/pi_1')).rejects.toThrow(why)
    expect(sent).toEqual([])
  })

  it('stops at its cap, before a payment link even opens a charge', async () => {
    await expect(buy('/pay/pi_1', { max: '1.99' })).rejects.toThrow('more than')
    await expect(buy('/l/tips', { amount: '3', max: '2' })).rejects.toThrow('more than')
    expect(opened).toEqual([])
    expect(sent).toEqual([])
  })

  it('says who pays and how much on a link that lets it choose', async () => {
    await expect(buy('/l/tips')).rejects.toThrow('choose how much')
    await buy('/l/tips', { amount: '2.00' })
    expect(opened).toEqual([{ amount: '2.00', name: 'Buyer, Bakery' }])
  })

  it('looks before calling a dropped payment failed', async () => {
    relay = 'drop'
    expect(JSON.parse((await buy('/pay/pi_1')).body)).toMatchObject({ paid: true })
    expect(sent).toHaveLength(1)
  })
})
