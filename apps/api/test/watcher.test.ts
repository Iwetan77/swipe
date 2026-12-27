import { contracts } from '@swipe/chain'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { startWatcher } from '../src/watcher/index.js'
import type { PaymentEvent } from '../src/watcher/settle.js'
import type { EventPage } from '../src/watcher/source.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const NOW = 1_800_000_000_000
const LATEST = 10_000
const at = (ledger: number) => `${BigInt(ledger) << 32n}-0000000000`

/** A server that comes back 1,000 ledgers behind, on a network busy with other people's payments. */
async function behind(paidIn: number | null, perPage = 100) {
  let now = NOW
  const deps = testDeps(fakeChain().chain, () => now)
  const app = createApp(deps)
  const send = (path: string, body: string, headers = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    })
  const made = await send('/v1/businesses', JSON.stringify({ name: 'Ada', account: ACCOUNT }))
  const h = { authorization: `Bearer ${((await made.json()) as { api_key: string }).api_key}` }
  await send('/v1/business/activate', '{"rule_id":1}', h)
  const intent = (await (
    await send('/v1/payment_intents', '{"amount":"2.50"}', { ...h, 'idempotency-key': 'k' })
  ).json()) as { id: string; invoice_id: string }
  deps.db.sqlite
    .prepare("INSERT INTO kv (key, value) VALUES ('watcher.cursor', ?)")
    .run(at(LATEST - 1000))
  // It was away long enough for the charge to run out of time.
  now += 2 * 24 * 3600_000

  const paid: PaymentEvent = {
    eventId: 'ev-1',
    kind: 'registry',
    txHash: 'tx-1',
    ledger: paidIn ?? 0,
    closedAt: NOW,
    token: contracts.usdc,
    from: 'GPAYER',
    to: ACCOUNT,
    invoiceId: BigInt(intent.invoice_id),
    amount: 25_000_000n,
  }
  const read = vi.fn(async (from: { cursor: string } | { startLedger: number }) => {
    const start = 'cursor' in from ? Number(BigInt(from.cursor.split('-')[0] ?? 0) >> 32n) : 0
    const end = Math.min(LATEST, start + perPage)
    const page: EventPage = {
      payments: paidIn !== null && paidIn > start && paidIn <= end ? [paid] : [],
      cursor: at(end),
      latestLedger: LATEST,
      oldestLedger: 1,
    }
    return page
  })
  const watcher = startWatcher(deps, { intervalMs: 1e9, read })
  const settled = async () => {
    await vi.waitFor(() => expect(read.mock.results.length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    watcher.stop()
    const row = deps.db.sqlite
      .prepare('SELECT status FROM payment_intents WHERE id = ?')
      .get(intent.id) as { status: string }
    return { status: row.status, reads: read.mock.calls.length, ...watcher.state() }
  }
  return { settled }
}

describe('a server that comes back behind', () => {
  it('reads on through pages with nothing for it, to the payment that waits', async () => {
    const s = await (await behind(LATEST - 150)).settled()
    expect(s).toMatchObject({ status: 'paid', watching: true })
  })

  it('stops when it has reached the newest ledger, and only then lets old charges run out', async () => {
    const s = await (await behind(null)).settled()
    expect(s).toMatchObject({ status: 'expired', watching: true, reads: 10 })
  })

  it('says it is not keeping up, and expires nothing, while there is still more to read', async () => {
    const s = await (await behind(null, 5)).settled()
    expect(s).toMatchObject({ status: 'requires_payment', watching: false, reads: 50 })
  })
})
