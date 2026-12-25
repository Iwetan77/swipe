import { ChainRejected, type SpendRules, smartAccounts, Unconfirmed } from '@swipe/chain'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { paymentIntents, subscriptions, webhookDeliveries } from '../src/db/index.js'
import { dueAt, startSubscriptionWorker } from '../src/subscriptions.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const CUSTOMER = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'
const DAY = 86_400_000
const START = Date.UTC(2027, 0, 31, 12)

type Payment = Parameters<ChainPort['payWithKey']>[0]

async function setup(link: Record<string, unknown> = {}) {
  let now = START
  const { chain } = fakeChain()
  const paid: Payment[] = []
  /** The rule on the customer's account, as the chain has it. */
  const onChain: { rule: { key: string; token: string; rules: SpendRules } | null; no: unknown } = {
    rule: null,
    no: null,
  }
  Object.assign(chain, {
    contractWasm: async () => smartAccounts.accountWasmHash,
    readKeyRule: async () =>
      onChain.rule && {
        keys: [onChain.rule.key],
        contract: onChain.rule.token,
        hasSpendPolicy: true,
        validUntil: null,
      },
    readSpendKey: async () => onChain.rule && { rules: onChain.rule.rules, frozen: false },
    payWithKey: async (p: Payment) => {
      if (onChain.no) throw onChain.no
      paid.push(p)
      return { hash: `h-${paid.length}` }
    },
  })
  const deps = testDeps(chain, () => now)
  const app = createApp(deps)
  let key = ''
  let n = 0
  const call = async (method: string, path: string, body?: unknown, auth = key) => {
    const res = await app.request(path, {
      method,
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        'content-type': 'application/json',
        'idempotency-key': `k${n++}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes
    return { status: res.status, body: (await res.json()) as any }
  }
  key = (await call('POST', '/v1/businesses', { name: 'Ada Gym', account: ACCOUNT })).body.api_key
  await call('POST', '/v1/business/activate', { rule_id: 1 })
  const made = await call('POST', '/v1/links', {
    title: 'Gym membership',
    amount: '20',
    every: 'month',
    ...link,
  })
  const slug = made.body.url?.split('/l/')[1]?.split('?')[0]
  const worker = startSubscriptionWorker(deps, 1_000_000)

  const ask = (body: unknown = { account: CUSTOMER, name: 'Ama' }) =>
    call('POST', `/v1/l/${slug}/subscribe`, body, '')
  /** What the customer's passkey does: puts the rule on their account. */
  const agree = (asked: { public_key: string; token: string; rules: Record<string, string> }) => {
    onChain.rule = {
      key: asked.public_key,
      token: asked.token,
      rules: {
        limit: BigInt(asked.rules.limit_units ?? 0),
        periodLedgers: Number(asked.rules.period_ledgers),
        maxPayment: BigInt(asked.rules.max_payment_units ?? 0),
        approvalOver: BigInt(asked.rules.approval_over_units ?? 0),
        payees: asked.rules.payees as unknown as string[],
      },
    }
  }
  const begin = async () => {
    const { body } = await ask()
    agree(body)
    await call('POST', `/v1/subscribe/${body.id}/start`, { rule_id: 4 }, '')
    return body.id as string
  }
  /** The watcher sees the money land. */
  const land = async () => {
    await deps.db
      .update(paymentIntents)
      .set({ status: 'paid', paidAt: now })
      .where(eq(paymentIntents.status, 'requires_payment'))
    await worker.tick()
  }
  const sub = async (id: string) => (await call('GET', `/v1/subscriptions/${id}`)).body
  const told = async () => (await deps.db.select().from(webhookDeliveries)).map((d) => d.type)
  return {
    deps,
    call,
    made,
    slug,
    worker,
    paid,
    onChain,
    ask,
    agree,
    begin,
    land,
    sub,
    told,
    go: (ms: number) => {
      now += ms
    },
    at: (ms: number) => {
      now = ms
    },
  }
}

describe('subscriptions', () => {
  it('takes the first payment when the customer agrees, and one more each month', async () => {
    const t = await setup()
    const id = await t.begin()
    expect(t.paid).toHaveLength(1)
    expect(t.paid[0]).toMatchObject({ account: CUSTOMER, ruleId: 4, amount: 200_000_000n })
    // It goes to the payment's own address, so it settles like any other.
    const [intent] = await t.deps.db.select().from(paymentIntents)
    expect(t.paid[0]?.to).toBe(intent?.payTo)
    expect(intent).toMatchObject({ subscriptionId: id, description: 'Gym membership · Ama' })

    await t.land()
    expect(await t.sub(id)).toMatchObject({
      status: 'active',
      paid_count: 1,
      next_payment_at: '2027-02-28T12:00:00.000Z',
      customer: { name: 'Ama', account: CUSTOMER },
    })

    // Nothing more until it is due.
    t.at(Date.UTC(2027, 1, 28, 11))
    await t.worker.tick()
    expect(t.paid).toHaveLength(1)
    t.at(Date.UTC(2027, 1, 28, 12))
    await t.worker.tick()
    expect(t.paid).toHaveLength(2)
    await t.land()
    // Back to the 31st: the short month didn't move it.
    expect((await t.sub(id)).next_payment_at).toBe('2027-03-31T12:00:00.000Z')

    const link = await t.call('GET', `/v1/links/${t.made.body.id}`)
    expect(link.body).toMatchObject({ every: 'month', paid_count: 2, paid_amount: '40' })
  })

  it('asks the customer’s account for no more than this price, to this business', async () => {
    const t = await setup()
    const { body } = await t.ask()
    expect(body.rules).toEqual({
      limit_units: '200000000',
      period_ledgers: 432_000,
      max_payment_units: '200000000',
      approval_over_units: '0',
      payees: [ACCOUNT],
    })
    // The key itself is never shown.
    expect(JSON.stringify(body)).not.toMatch(/"S[A-Z2-7]{55}"/)
    // Trying again before agreeing doesn't leave a second one behind.
    expect((await t.ask()).body.id).toBe(body.id)
  })

  it('does not begin until the account really allows exactly that', async () => {
    const t = await setup()
    const { body } = await t.ask()
    const start = () => t.call('POST', `/v1/subscribe/${body.id}/start`, { rule_id: 4 }, '')
    expect((await start()).status).toBe(422)
    t.agree({ ...body, rules: { ...body.rules, limit_units: '900000000' } })
    expect((await start()).status).toBe(422)
    t.agree({ ...body, public_key: 'GSOMEONEELSE' })
    expect((await start()).status).toBe(422)
    expect(t.paid).toHaveLength(0)
    // And the business is not shown somebody who never agreed.
    expect((await t.call('GET', '/v1/subscriptions')).body.data).toEqual([])
    t.agree(body)
    expect((await start()).body).toMatchObject({ status: 'active' })
    expect(t.paid).toHaveLength(1)
    expect((await t.ask()).body.error.code).toBe('already_subscribed')
  })

  it('does not send a payment twice while the first may still land', async () => {
    const t = await setup()
    t.onChain.no = new Unconfirmed('h-lost')
    const id = await t.begin()
    t.onChain.no = null
    await t.worker.tick()
    t.go(60_000)
    await t.worker.tick()
    expect(t.paid).toHaveLength(0)
    await t.land()
    expect(await t.sub(id)).toMatchObject({ paid_count: 1 })
    t.go(5 * 60_000)
    await t.worker.tick()
    expect(t.paid).toHaveLength(0)
  })

  it('tries again when there isn’t enough money, and tells the business once', async () => {
    const t = await setup()
    const id = await t.begin()
    await t.land()
    t.at(Date.UTC(2027, 1, 28, 12))
    t.onChain.no = new ChainRejected('not enough balance')
    await t.worker.tick()
    expect(await t.sub(id)).toMatchObject({
      status: 'past_due',
      problem: 'There wasn’t enough money in their account.',
    })
    t.go(7 * 3_600_000)
    await t.worker.tick()
    expect((await t.told()).filter((x) => x === 'subscription.past_due')).toHaveLength(1)

    t.onChain.no = null
    t.go(7 * 3_600_000)
    await t.worker.tick()
    expect(t.paid).toHaveLength(2)
    await t.land()
    // Late, but the next one is still due on its own day.
    expect(await t.sub(id)).toMatchObject({
      status: 'active',
      paid_count: 2,
      problem: null,
      next_payment_at: '2027-03-31T12:00:00.000Z',
    })
  })

  it('takes a late payment as soon as the customer has added money', async () => {
    const t = await setup()
    t.onChain.no = new ChainRejected('not enough balance')
    const id = await t.begin()
    const retry = () => t.call('POST', `/v1/subscribe/${id}/retry`, {}, '')
    expect((await retry()).body).toMatchObject({ status: 'past_due' })
    t.onChain.no = null
    await retry()
    await retry()
    expect(t.paid).toHaveLength(1)
    await t.land()
    expect(await t.sub(id)).toMatchObject({ status: 'active', paid_count: 1 })
  })

  it('ends after a week unpaid, and forgets the key', async () => {
    const t = await setup()
    const id = await t.begin()
    await t.land()
    t.onChain.no = new ChainRejected('not enough balance')
    t.at(Date.UTC(2027, 1, 28, 12))
    await t.worker.tick()
    t.go(7 * DAY + 1)
    await t.worker.tick()
    expect(await t.sub(id)).toMatchObject({ status: 'ended', ended_by: 'unpaid' })
    const [row] = await t.deps.db.select().from(subscriptions)
    expect(row?.secret).toBe('')
    const open = await t.deps.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.status, 'requires_payment'))
    expect(open).toEqual([])
    expect(await t.told()).toContain('subscription.ended')
  })

  it('ends when the customer takes the permission back, and only then', async () => {
    const t = await setup()
    const id = await t.begin()
    await t.land()
    const say = () => t.call('POST', `/v1/subscribe/${id}/ended`, {}, '')
    expect((await say()).status).toBe(409)
    t.onChain.rule = null
    expect((await say()).body).toMatchObject({ status: 'ended', ended_by: 'customer' })
    t.at(Date.UTC(2027, 1, 28, 12))
    await t.worker.tick()
    expect(t.paid).toHaveLength(1)
  })

  it('notices a permission taken back somewhere else', async () => {
    const t = await setup()
    const id = await t.begin()
    await t.land()
    t.onChain.rule = null
    t.onChain.no = new ChainRejected('no such rule')
    t.at(Date.UTC(2027, 1, 28, 12))
    await t.worker.tick()
    expect(await t.sub(id)).toMatchObject({ status: 'ended', ended_by: 'customer' })
  })

  it('lets the business stop one, and nobody else’s', async () => {
    const t = await setup()
    const id = await t.begin()
    await t.land()
    const other = await t.call('POST', '/v1/businesses', { name: 'Other', account: CUSTOMER }, '')
    const theirs = await t.call('POST', `/v1/subscriptions/${id}/cancel`, {}, other.body.api_key)
    expect(theirs.status).toBe(404)
    expect((await t.call('POST', `/v1/subscriptions/${id}/cancel`, {})).body).toMatchObject({
      status: 'ended',
      ended_by: 'business',
    })
    t.at(Date.UTC(2027, 1, 28, 12))
    await t.worker.tick()
    expect(t.paid).toHaveLength(1)
  })

  it('does not collect the days it missed while the server was off', async () => {
    const t = await setup({ every: 'day' })
    const id = await t.begin()
    await t.land()
    t.go(5 * DAY + 3_600_000)
    await t.worker.tick()
    await t.land()
    await t.worker.tick()
    expect(t.paid).toHaveLength(2)
    expect((await t.sub(id)).next_payment_at).toBe('2027-02-06T12:00:00.000Z')
  })

  it('lets one charge go when the business cancels it, and carries on after', async () => {
    const t = await setup({ every: 'week' })
    t.onChain.no = new ChainRejected('not enough balance')
    const id = await t.begin()
    await t.deps.db.update(paymentIntents).set({ status: 'canceled' })
    t.onChain.no = null
    await t.worker.tick()
    expect(await t.sub(id)).toMatchObject({ status: 'active', paid_count: 0 })
    t.go(7 * DAY)
    await t.worker.tick()
    expect(t.paid).toHaveLength(1)
    await t.land()
    expect(await t.sub(id)).toMatchObject({ paid_count: 1 })
  })

  it('shows a customer what their account pays for, without names', async () => {
    const t = await setup()
    await t.begin()
    const { body } = await t.call('GET', `/v1/accounts/${CUSTOMER}/subscriptions`, undefined, '')
    expect(body.data).toMatchObject([
      { title: 'Gym membership', amount: '20', every: 'month', business: { name: 'Ada Gym' } },
    ])
    expect(JSON.stringify(body)).not.toContain('Ama')
  })

  it('needs a set price to repeat, and is not paid like a one-off', async () => {
    const open = await setup({ amount: undefined })
    expect(open.made).toMatchObject({ status: 400, body: { error: { code: 'amount_required' } } })
    const t = await setup()
    expect((await t.call('POST', `/v1/l/${t.slug}/pay`, { name: 'Ama' }, '')).status).toBe(409)
  })

  it('keeps the day of the month', () => {
    const from = Date.UTC(2028, 0, 31, 9, 30)
    const days = [1, 2, 3, 12].map((c) => new Date(dueAt(from, 'month', c)).toISOString())
    expect(days).toEqual([
      '2028-02-29T09:30:00.000Z',
      '2028-03-31T09:30:00.000Z',
      '2028-04-30T09:30:00.000Z',
      '2029-01-31T09:30:00.000Z',
    ])
  })
})
