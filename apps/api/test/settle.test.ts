import { contracts } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { type PaymentEvent, settle } from '../src/watcher/settle.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const NOW = 1_800_000_000_000

async function paidSetup() {
  const deps = testDeps(fakeChain().chain, () => NOW)
  const app = createApp(deps)
  const biz = (await (
    await app.request('/v1/businesses', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ada', account: ACCOUNT }),
    })
  ).json()) as { api_key: string }
  const h = { authorization: `Bearer ${biz.api_key}`, 'content-type': 'application/json' }
  await app.request('/v1/business/activate', { method: 'POST', headers: h, body: '{"rule_id":1}' })
  const intent = (await (
    await app.request('/v1/payment_intents', {
      method: 'POST',
      headers: { ...h, 'idempotency-key': 'k' },
      body: '{"amount":"2.50"}',
    })
  ).json()) as { id: string; invoice_id: string }
  const event = (over: Partial<PaymentEvent> = {}): PaymentEvent => ({
    eventId: 'ev-1',
    kind: 'transfer',
    txHash: 'tx-1',
    ledger: 100,
    closedAt: NOW,
    token: contracts.usdc,
    from: 'GPAYER',
    to: ACCOUNT,
    invoiceId: BigInt(intent.invoice_id),
    amount: 25_000_000n,
    ...over,
  })
  const status = () =>
    deps.db.sqlite
      .prepare('SELECT status, paid_tx FROM payment_intents WHERE id = ?')
      .get(intent.id) as {
      status: string
      paid_tx: string | null
    }
  const webhooks = () =>
    (
      deps.db.sqlite
        .prepare('SELECT COUNT(*) n FROM webhook_deliveries WHERE intent_id = ?')
        .get(intent.id) as { n: number }
    ).n
  return { deps, intent, event, status, webhooks }
}

describe('settle', () => {
  it('settles a matching payment once and queues one webhook', async () => {
    const s = await paidSetup()
    expect(settle(s.deps.db.sqlite, s.event(), NOW).outcome).toBe('settled')
    expect(s.status()).toEqual({ status: 'paid', paid_tx: 'tx-1' })
    expect(s.webhooks()).toBe(1)
  })

  it('ignores the same event seen twice (watcher replay)', async () => {
    const s = await paidSetup()
    settle(s.deps.db.sqlite, s.event(), NOW)
    expect(settle(s.deps.db.sqlite, s.event(), NOW).outcome).toBe('already_seen')
    expect(s.webhooks()).toBe(1)
  })

  it('records a second, different payment as a duplicate and keeps the first', async () => {
    const s = await paidSetup()
    settle(s.deps.db.sqlite, s.event({ kind: 'registry' }), NOW)
    const second = settle(s.deps.db.sqlite, s.event({ eventId: 'ev-2', txHash: 'tx-2' }), NOW)
    expect(second.outcome).toBe('duplicate')
    expect(s.status().paid_tx).toBe('tx-1')
    expect(s.webhooks()).toBe(1)
  })

  it('does not settle on a wrong amount or a wrong token', async () => {
    const s = await paidSetup()
    expect(settle(s.deps.db.sqlite, s.event({ amount: 24_999_999n }), NOW).outcome).toBe(
      'wrong_amount',
    )
    expect(
      settle(s.deps.db.sqlite, s.event({ eventId: 'ev-3', token: contracts.eurc }), NOW).outcome,
    ).toBe('wrong_token')
    expect(s.status().status).toBe('requires_payment')
    expect(s.webhooks()).toBe(0)
  })

  it('does not settle a transfer that arrives after the intent expired', async () => {
    const s = await paidSetup()
    const late = s.event({ closedAt: NOW + 31 * 60 * 1000 })
    expect(settle(s.deps.db.sqlite, late, NOW).outcome).toBe('expired')
    expect(s.status().status).toBe('requires_payment')
  })

  it('does not settle money sent to a cancelled charge', async () => {
    const s = await paidSetup()
    s.deps.db.sqlite
      .prepare("UPDATE payment_intents SET status = 'canceled' WHERE id = ?")
      .run(s.intent.id)
    expect(settle(s.deps.db.sqlite, s.event(), NOW).outcome).toBe('canceled')
    expect(s.status().status).toBe('canceled')
  })

  it('skips money for accounts it does not serve, and unknown invoices', async () => {
    const s = await paidSetup()
    expect(settle(s.deps.db.sqlite, s.event({ to: 'CSOMEONEELSE' }), NOW).outcome).toBe('not_ours')
    expect(settle(s.deps.db.sqlite, s.event({ eventId: 'ev-9', invoiceId: 1n }), NOW).outcome).toBe(
      'unknown_invoice',
    )
  })
})
