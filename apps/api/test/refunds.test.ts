import { Address, Keypair, xdr } from '@stellar/stellar-sdk'
import { ChainRejected, contracts, sendArgs, Unconfirmed } from '@swipe/chain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { chainPayments, paymentIntents, webhookDeliveries } from '../src/db/schema.js'
import { startRefundWorker } from '../src/refunds.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const ADA = Keypair.random().publicKey()
const BAYO = Keypair.random().publicKey()
const TX = 'b'.repeat(64)

/** The transfer as the owner signs it. */
function signed(to: string, amount: bigint, over: { from?: string; token?: string } = {}) {
  const call = new xdr.InvokeContractArgs({
    contractAddress: new Address(over.token ?? contracts.usdc).toScAddress(),
    functionName: 'transfer',
    args: sendArgs({ from: over.from ?? ACCOUNT, to, amount }),
  })
  return {
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(call).toXdr('base64'),
    auth: [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
          subInvocations: [],
        }),
      }).toXdr('base64'),
    ],
  }
}

/** A business with one $12.50 charge that Ada paid. */
async function setup(over: Partial<ChainPort> = {}) {
  let time = 1_800_000_000_000
  const { chain, calls } = fakeChain(over)
  const deps = testDeps(chain, () => time)
  const app = createApp(deps)
  const send = async (path: string, body?: unknown, key?: string, idem?: string) => {
    const res = await app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: `Bearer ${key}` } : {}),
        ...(idem ? { 'idempotency-key': idem } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // biome-ignore lint/suspicious/noExplicitAny: whatever the API answers
    const json = (await res.json()) as any
    return { status: res.status, json, code: json.error?.code as string | undefined }
  }
  const owner = (await send('/v1/businesses', { name: 'Ada Bakery', account: ACCOUNT })).json
    .api_key as string
  const own = (path: string, body?: unknown, idem?: string) => send(path, body, owner, idem)
  await own('/v1/business/activate', { rule_id: 1 })
  const intent = (await own('/v1/payment_intents', { amount: '12.50' }, 'order-1')).json.id
  await deps.db
    .update(paymentIntents)
    .set({ status: 'paid', payer: ADA, paidAt: time, paidTx: 'a'.repeat(64) })
    .where(eq(paymentIntents.id, intent))
  let n = 0
  const ask = (more: object = {}, idem = `r-${n++}`) =>
    own('/v1/refunds', { payment_intent: intent, ...more }, idem)
  return {
    deps,
    calls,
    send,
    own,
    ask,
    intent,
    wait: (ms: number) => {
      time += ms
    },
    submits: () => calls.filter((c) => c.fn === 'submitSponsored').length,
    hooks: () => deps.db.select().from(webhookDeliveries),
    charge: async () => (await own(`/v1/payment_intents/${intent}`)).json,
  }
}

describe('asking for a refund', () => {
  it('takes all of it, or a part, and never more than was paid', async () => {
    const s = await setup()
    const part = await s.ask({ amount: '2.50', reason: 'One was burnt' })
    expect(part).toMatchObject({
      status: 201,
      json: { status: 'requested', amount: '2.5', asset: 'USDC', reason: 'One was burnt' },
    })
    expect((await s.ask({ amount: '10.01' })).code).toBe('too_much')
    expect((await s.ask()).json.amount).toBe('10')
    expect((await s.ask()).code).toBe('too_much')
    // Nothing has moved, so the charge still says all of it is the business's.
    expect((await s.charge()).amount_refunded).toBe('0')
    expect(s.submits()).toBe(0)
  })

  it('gives back what a cancelled one was holding', async () => {
    const s = await setup()
    const all = (await s.ask()).json
    expect((await s.own(`/v1/refunds/${all.id}/cancel`, {})).json.status).toBe('canceled')
    expect((await s.ask()).status).toBe(201)
  })

  it('makes one refund for one Idempotency-Key', async () => {
    const s = await setup()
    const first = await s.ask({ amount: '1' }, 'same')
    const again = await s.ask({ amount: '1' }, 'same')
    expect(again).toMatchObject({ status: 200, json: { id: first.json.id } })
    expect((await s.ask({ amount: '2' }, 'same')).code).toBe('idempotency_key_reused')
    expect((await s.own('/v1/refunds')).json.data).toHaveLength(1)
  })

  it('needs a paid charge of this business, and a real amount', async () => {
    const s = await setup()
    const open = (await s.own('/v1/payment_intents', { amount: '3' }, 'order-2')).json.id
    expect((await s.ask({ payment_intent: open })).code).toBe('not_paid')
    expect((await s.ask({ amount: '0' })).code).toBe('invalid_amount')
    expect((await s.ask({ amount: 'lots' })).code).toBe('invalid_amount')
    const other = (await s.send('/v1/businesses', { name: 'Other', account: contracts.usdc })).json
    const theirs = await s.send('/v1/refunds', { payment_intent: s.intent }, other.api_key, 'x')
    expect(theirs.code).toBe('not_found')
    const mine = (await s.ask()).json.id
    expect((await s.send(`/v1/refunds/${mine}`, undefined, other.api_key)).code).toBe('not_found')
  })
})

describe('sending a refund', () => {
  const $12 = 125_000_000n

  it('goes back to whoever paid, once, and says so on the charge and by webhook', async () => {
    const s = await setup({ submitSponsored: async () => ({ hash: TX, route: 'test', ledger: 7 }) })
    const id = (await s.ask()).json.id
    expect((await s.own(`/v1/refunds/${id}`)).json.came_from).toBe(ADA)
    expect((await s.own(`/v1/refunds/${id}/prepare`, {})).json).toMatchObject({ to: ADA })
    const done = await s.own(`/v1/refunds/${id}/submit`, signed(ADA, $12))
    expect(done.json).toMatchObject({ status: 'refunded', tx: TX })
    const again = await s.own(`/v1/refunds/${id}/submit`, signed(ADA, $12))
    expect(again.json.status).toBe('refunded')
    expect(await s.charge()).toMatchObject({ status: 'paid', amount_refunded: '12.5' })
    expect((await s.hooks()).filter((h) => h.type === 'refund.sent')).toHaveLength(1)
    expect((await s.own(`/v1/refunds/${id}/cancel`, {})).code).toBe('not_open')
  })

  it('sends only this refund: not another amount, place, account or token', async () => {
    const s = await setup()
    const id = (await s.ask()).json.id
    const submit = (body: object) => s.own(`/v1/refunds/${id}/submit`, body)
    expect((await submit(signed(ADA, $12))).code).toBe('mismatch') // Not prepared yet.
    await s.own(`/v1/refunds/${id}/prepare`, {})
    for (const wrong of [
      signed(ADA, $12 + 1n),
      signed(BAYO, $12),
      signed(ADA, $12, { from: contracts.usdc }),
      signed(ADA, $12, { token: contracts.eurc }),
    ])
      expect((await submit(wrong)).code).toBe('mismatch')
    expect(s.submits()).toBe(0)
  })

  it('asks for an address when the money can’t go straight back', async () => {
    const memo = { exists: true, takesUsdc: true, needsMemo: true }
    const s = await setup({
      classicRecipient: async (a) => (a === ADA ? memo : { ...memo, needsMemo: false }),
    })
    const id = (await s.ask()).json.id
    expect((await s.own(`/v1/refunds/${id}`)).json.came_from).toBeNull()
    expect((await s.own(`/v1/refunds/${id}/prepare`, {})).code).toBe('needs_address')
    expect((await s.own(`/v1/refunds/${id}/prepare`, { to: 'nonsense' })).code).toBe('bad_address')
    expect((await s.own(`/v1/refunds/${id}/prepare`, { to: BAYO })).json.to).toBe(BAYO)
    const sent = await s.own(`/v1/refunds/${id}/submit`, signed(BAYO, $12))
    expect(sent.json).toMatchObject({ status: 'refunded', to: BAYO })
  })

  it('lets the business’s own app ask, and never send', async () => {
    const s = await setup()
    const made = await s.own('/v1/business/app_keys', { name: 'Shop' })
    const key = made.json.secret as string
    expect(typeof key).toBe('string')
    const asked = await s.send('/v1/refunds', { payment_intent: s.intent }, key, 'app-1')
    expect(asked.status).toBe(201)
    for (const step of ['prepare', 'submit'])
      expect((await s.send(`/v1/refunds/${asked.json.id}/${step}`, {}, key)).code).toBe('app_key')
  })

  it('returns an extra payment on its own, leaving the charge as it was', async () => {
    const s = await setup()
    const [{ businessId = '' } = {}] = await s.deps.db.select().from(paymentIntents)
    await s.deps.db.insert(chainPayments).values({
      eventId: 'ev-2',
      intentId: s.intent,
      businessId,
      kind: 'transfer',
      txHash: 'c'.repeat(64),
      ledger: 9,
      from: BAYO,
      token: contracts.usdc,
      amount: '40000000',
      outcome: 'duplicate',
      seenAt: s.deps.now(),
    })
    expect((await s.ask({ payment: 'nope' })).code).toBe('no_such_payment')
    const r = (await s.ask({ payment: 'ev-2' })).json
    expect(r).toMatchObject({ amount: '4', payment: 'ev-2' })
    await s.own(`/v1/refunds/${r.id}/prepare`, {})
    await s.own(`/v1/refunds/${r.id}/submit`, signed(BAYO, 40_000_000n))
    expect((await s.charge()).amount_refunded).toBe('0')
    expect((await s.ask()).json.amount).toBe('12.5')
  })
})

describe('a refund that doesn’t get a straight answer', () => {
  const $12 = 125_000_000n
  const start = async (over: Partial<ChainPort>) => {
    const s = await setup(over)
    const id = (await s.ask()).json.id as string
    await s.own(`/v1/refunds/${id}/prepare`, {})
    return { ...s, id, submit: () => s.own(`/v1/refunds/${id}/submit`, signed(ADA, $12)) }
  }

  it('says why the network refused it, and can be swiped again', async () => {
    let no = true
    const s = await start({
      submitSponsored: async () => {
        if (no) throw new ChainRejected('balance is not sufficient')
        return { hash: TX, route: 'test', ledger: 7 }
      },
    })
    expect((await s.submit()).code).toBe('refused')
    const back = (await s.own(`/v1/refunds/${s.id}`)).json
    expect(back.status).toBe('requested')
    expect(back.problem).toBeTruthy()
    no = false
    expect((await s.submit()).json).toMatchObject({ status: 'refunded', problem: null })
  })

  it('finds one that landed after its answer was lost, with nobody watching', async () => {
    let landed = false
    const s = await start({
      submitSponsored: async () => {
        throw new Unconfirmed(TX)
      },
      txState: async () => (landed ? 'success' : 'unknown'),
    })
    expect((await s.submit()).json.status).toBe('sending')
    const worker = startRefundWorker(s.deps, 1e9)
    await worker.tick()
    expect((await s.charge()).amount_refunded).toBe('0')
    landed = true
    await worker.tick()
    worker.stop()
    expect((await s.own(`/v1/refunds/${s.id}`)).json).toMatchObject({ status: 'refunded', tx: TX })
    expect((await s.hooks()).filter((h) => h.type === 'refund.sent')).toHaveLength(1)
  })

  it('is given back to the owner only once it can’t land any more', async () => {
    const s = await start({
      submitSponsored: async () => {
        throw new Unconfirmed(TX)
      },
    })
    await s.submit()
    s.wait(5 * 60_000)
    expect((await s.own(`/v1/refunds/${s.id}`)).json.status).toBe('sending')
    s.wait(6 * 60_000)
    expect((await s.own(`/v1/refunds/${s.id}`)).json.status).toBe('requested')
  })
})
