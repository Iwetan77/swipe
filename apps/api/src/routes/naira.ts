import { isMainnet } from '@swipe/chain'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { clientIp } from '../client-ip.js'
import { config } from '../config.js'
import type { Deps } from '../context.js'
import { dayaFits } from '../daya-client.js'
import { businesses, kv, nairaPayments, paymentIntents } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import { dayaNaira } from '../naira/daya.js'
import { practiceNaira } from '../naira/practice.js'
import type { NairaProvider } from '../naira/provider.js'
import { applyNaira, type NairaRow } from '../naira/worker.js'
import { OffRampError } from '../offramp/provider.js'
import { rateLimit } from '../relay.js'
import { registerOnChain } from './intents.js'

/*
 * Pay with naira, from the checkout. Public, like the rest of checkout: whoever has the payment
 * link can open a bank account for it and follow it. The account pays one charge and nothing else.
 */

const DOLLAR = 10_000_000n
/** Pretend naira pays out real test dollars from Swipe's balance, so there is only so much of it. */
const PRACTICE_MOST = 200n * DOLLAR
const PRACTICE_PER_DAY = 2_000n * DOLLAR
/** A bank transfer needs a little time before the charge closes. */
const LEAST_TIME_MS = 5 * 60_000

/** Daya when it is set up for this network; practice on testnet; nothing on mainnet without it. */
export function pickNaira(now: () => number): NairaProvider | null {
  const d = config.daya
  if (dayaFits(d) && d.customerId) return dayaNaira(d, { now })
  return isMainnet ? null : practiceNaira(now)
}

export function nairaJson(r: NairaRow) {
  return {
    id: r.id,
    object: 'naira_payment' as const,
    status: r.status,
    /** false: no real naira moves. */
    live: r.live,
    ngn: r.ngn,
    rate: r.rate,
    fee_ngn: r.feeNgn,
    bank: { name: r.bankName, account_number: r.accountNumber, account_name: r.accountName },
    problem: r.problem,
    settle_tx: r.settleTx,
    expires_at: new Date(r.expiresAt).toISOString(),
  }
}

export function nairaRoutes(deps: Deps, provider: NairaProvider | null) {
  const app = new Hono()
  const openLimit = rateLimit(20, 60 * 60_000, deps.now)
  const simulateLimit = rateLimit(20, 60 * 60_000, deps.now)

  const find = async (id: string) => {
    const [row] = await deps.db.select().from(nairaPayments).where(eq(nairaPayments.id, id))
    if (!row) throw new ApiError(404, 'not_found', 'No such naira payment.')
    return row
  }
  const asked = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p
    } catch (err) {
      if (err instanceof OffRampError) throw new ApiError(err.status, 'bank_refused', err.message)
      throw err
    }
  }

  /** Open the bank account for a charge, or return the one already open for it. */
  app.post('/v1/checkout/:id/naira', async (c) => {
    if (!provider)
      throw new ApiError(503, 'naira_unavailable', 'Paying in naira is not available here.')
    openLimit(clientIp(c))
    const [found] = await deps.db
      .select({ intent: paymentIntents, business: businesses })
      .from(paymentIntents)
      .innerJoin(businesses, eq(businesses.id, paymentIntents.businessId))
      .where(eq(paymentIntents.id, c.req.param('id')))
    if (!found) throw new ApiError(404, 'not_found', 'No such payment.')
    const { intent, business } = found
    const now = deps.now()
    if (intent.status !== 'requires_payment' || now > intent.expiresAt)
      throw new ApiError(409, 'not_payable', 'This payment is closed; there is nothing to pay.')
    if (intent.asset !== 'USDC')
      throw new ApiError(422, 'dollars_only', 'Only dollar charges can be paid in naira.')
    const units = BigInt(intent.amount)
    if (!provider.live && units > PRACTICE_MOST)
      throw new ApiError(422, 'too_much', 'Naira pays charges of up to $200.')

    const open = await deps.db
      .select()
      .from(nairaPayments)
      .where(
        and(
          eq(nairaPayments.intentId, intent.id),
          inArray(nairaPayments.status, ['waiting', 'received', 'review', 'settling', 'settled']),
        ),
      )
      .orderBy(desc(nairaPayments.createdAt))
    const current = open.find((r) => r.status !== 'waiting' || r.expiresAt > now + 60_000)
    if (current) return c.json(nairaJson(current))
    if (intent.expiresAt - now < LEAST_TIME_MS)
      throw new ApiError(
        409,
        'closing_soon',
        'This charge closes too soon for a bank transfer. Ask for a new one, or pay in dollars.',
      )
    // Swipe will pay through the registry, so the invoice has to be there first.
    if (!(await registerOnChain(deps, business, intent)))
      throw new ApiError(409, 'not_ready', 'This business can’t take naira yet.')
    const account = await asked(
      provider.open({ units, idempotencyKey: `naira:${intent.id}:${open.length}` }),
    )
    const row = {
      id: newId('ngn'),
      intentId: intent.id,
      businessId: business.id,
      provider: provider.name,
      live: provider.live,
      ref: account.ref,
      ngn: account.ngn,
      rate: account.rate,
      feeNgn: account.feeNgn,
      bankName: account.bankName,
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      status: 'waiting' as const,
      problem: null,
      settleTx: null,
      // Naira sent after the charge closes could not pay it.
      expiresAt: Math.min(account.expiresAt, intent.expiresAt - 2 * 60_000),
      createdAt: now,
      updatedAt: now,
    }
    // Two taps at once open the same account (same key): keep the first row.
    await deps.db.insert(nairaPayments).values(row).onConflictDoNothing()
    const [kept] = await deps.db
      .select()
      .from(nairaPayments)
      .where(and(eq(nairaPayments.provider, row.provider), eq(nairaPayments.ref, row.ref)))
    return c.json(nairaJson(kept ?? row), 201)
  })

  app.get('/v1/naira/:id', async (c) => c.json(nairaJson(await find(c.req.param('id')))))

  /** Where no real naira moves: stand in for the customer's bank transfer. */
  app.post('/v1/naira/:id/simulate', async (c) => {
    simulateLimit(clientIp(c))
    const row = await find(c.req.param('id'))
    if (row.live || !provider?.simulate || provider.name !== row.provider)
      throw new ApiError(404, 'not_found', 'Send the transfer from your bank app.')
    if (row.status !== 'waiting') return c.json(nairaJson(row))
    if (deps.now() > row.expiresAt)
      throw new ApiError(409, 'expired', 'This account number has closed. Get a new one.')

    const [intent] = await deps.db
      .select({ amount: paymentIntents.amount })
      .from(paymentIntents)
      .where(eq(paymentIntents.id, row.intentId))
    const amount = BigInt(intent?.amount ?? 0)
    const day = `naira.day:${new Date(deps.now()).toISOString().slice(0, 10)}`
    const [spent] = await deps.db.select().from(kv).where(eq(kv.key, day))
    if (BigInt(spent?.value ?? 0) + amount > PRACTICE_PER_DAY)
      throw new ApiError(
        429,
        'practice_empty',
        'Naira payments are used up for today. Try tomorrow, or pay in dollars.',
      )
    await deps.db
      .insert(kv)
      .values({ key: day, value: amount.toString() })
      .onConflictDoUpdate({
        target: kv.key,
        set: {
          value: sql`CAST(CAST(${kv.value} AS INTEGER) + CAST(${amount.toString()} AS INTEGER) AS TEXT)`,
        },
      })

    await applyNaira(deps, row.id, await asked(provider.simulate(row.ref)))
    return c.json(nairaJson(await find(row.id)))
  })

  return app
}
