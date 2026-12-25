import { and, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import type { Deps } from '../context.js'
import { applyCrypto, type CryptoRow } from '../crypto/worker.js'
import { businesses, cryptoPayments, paymentIntents } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import { OffRampError } from '../offramp/provider.js'
import { takeFromToday } from '../practice-budget.js'
import { rateLimit } from '../relay.js'
import type { TopupProvider } from '../topup/provider.js'
import { registerOnChain } from './intents.js'

/*
 * Pay with any coin, from the checkout: no account, one payment. Public, like the rest of checkout.
 * The customer sends an exact amount to a one-time address, and the business gets the exact dollars.
 */

const DOLLAR = 10_000_000n
/** Pretend coins pay out real test dollars from Swipe's balance, so there is only so much of it. */
const PRACTICE_MOST = 200n * DOLLAR
const PRACTICE_PER_DAY = 2_000n * DOLLAR
/** The address closes this long before the charge does, so the dollars can still pay it. */
const TO_SETTLE_MS = 5 * 60_000
/** Long enough to open a wallet and send. */
const TO_SEND_MS = 5 * 60_000

const Open = z.object({ coin: z.string().min(1).max(200) })

export function cryptoJson(r: CryptoRow) {
  return {
    id: r.id,
    object: 'crypto_payment' as const,
    status: r.status,
    /** false: no real coins move. */
    live: r.live,
    coin: { id: r.coinId, symbol: r.symbol, chain: r.chain, network: r.network, logo: r.logo },
    send: r.send,
    address: r.address,
    memo: r.memo,
    seconds: r.seconds,
    problem: r.problem,
    settle_tx: r.settleTx,
    expires_at: new Date(r.expiresAt).toISOString(),
  }
}

export function cryptoRoutes(deps: Deps, provider: TopupProvider | null) {
  const app = new Hono()
  const openLimit = rateLimit(30, 60 * 60_000, deps.now)
  const simulateLimit = rateLimit(20, 60 * 60_000, deps.now)

  const find = async (id: string) => {
    const [row] = await deps.db.select().from(cryptoPayments).where(eq(cryptoPayments.id, id))
    if (!row) throw new ApiError(404, 'not_found', 'No such payment.')
    return row
  }
  const asked = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p
    } catch (err) {
      if (err instanceof OffRampError) throw new ApiError(err.status, 'coin_refused', err.message)
      throw err
    }
  }

  /** Open an address for a charge, or return the one already open for that coin. */
  app.post('/v1/checkout/:id/crypto', async (c) => {
    if (!provider)
      throw new ApiError(503, 'crypto_unavailable', 'Paying with crypto is not available here.')
    openLimit(clientIp(c))
    const body = Open.parse(await c.req.json())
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
      throw new ApiError(422, 'dollars_only', 'Only dollar charges can be paid with crypto.')
    const units = BigInt(intent.amount)
    if (!provider.live && units > PRACTICE_MOST)
      throw new ApiError(422, 'too_much', 'Crypto pays charges of up to $200.')

    const open = await deps.db
      .select()
      .from(cryptoPayments)
      .where(
        and(
          eq(cryptoPayments.intentId, intent.id),
          inArray(cryptoPayments.status, ['waiting', 'arriving', 'settling', 'settled']),
        ),
      )
      .orderBy(desc(cryptoPayments.createdAt))
    // Coins on their way come first, whichever coin is asked for: nobody should pay twice.
    const current =
      open.find((r) => r.status !== 'waiting') ??
      open.find((r) => r.coinId === body.coin && r.expiresAt > now + 60_000)
    if (current) return c.json(cryptoJson(current))

    const until = intent.expiresAt - TO_SETTLE_MS
    if (until - now < TO_SEND_MS)
      throw new ApiError(
        409,
        'closing_soon',
        'This charge closes too soon to pay with crypto. Ask for a new one, or pay another way.',
      )
    const coin = (await asked(provider.coins())).find((x) => x.id === body.coin)
    if (!coin) throw new ApiError(404, 'no_such_coin', 'That coin is not on the list.')
    // Swipe will pay through the registry, so the invoice has to be there first.
    if (!(await registerOnChain(deps, business, intent)))
      throw new ApiError(409, 'not_ready', 'This business can’t take crypto yet.')
    const a = await asked(provider.openExact({ coin, units, until }))
    if (now + a.seconds * 1000 > until)
      throw new ApiError(
        409,
        'too_slow',
        `${coin.symbol} on ${coin.chain} would arrive after this charge closes. Pick a faster coin.`,
      )
    const row: CryptoRow = {
      id: newId('cp'),
      intentId: intent.id,
      provider: provider.name,
      live: provider.live,
      coinId: coin.id,
      symbol: coin.symbol,
      chain: coin.chain,
      network: coin.network,
      logo: coin.logo,
      send: a.send,
      address: a.address,
      memo: a.memo,
      seconds: a.seconds,
      status: 'waiting',
      problem: null,
      settleTx: null,
      expiresAt: a.expiresAt,
      createdAt: now,
      updatedAt: now,
    }
    await deps.db.insert(cryptoPayments).values(row)
    return c.json(cryptoJson(row), 201)
  })

  app.get('/v1/crypto/:id', async (c) => c.json(cryptoJson(await find(c.req.param('id')))))

  /** Where no real coins move: stand in for the customer sending them. */
  app.post('/v1/crypto/:id/simulate', async (c) => {
    simulateLimit(clientIp(c))
    const row = await find(c.req.param('id'))
    if (row.live) throw new ApiError(404, 'not_found', 'Send the coins from your own wallet.')
    if (row.status !== 'waiting') return c.json(cryptoJson(row))
    if (deps.now() > row.expiresAt)
      throw new ApiError(409, 'expired', 'This address has closed. Get a new one.')
    const [intent] = await deps.db
      .select({ amount: paymentIntents.amount })
      .from(paymentIntents)
      .where(eq(paymentIntents.id, row.intentId))
    if (!(await takeFromToday(deps, 'crypto', BigInt(intent?.amount ?? 0), PRACTICE_PER_DAY)))
      throw new ApiError(
        429,
        'practice_empty',
        'Crypto payments are used up for today. Try tomorrow, or pay another way.',
      )
    await applyCrypto(deps, row.id, { status: 'settling' })
    return c.json(cryptoJson(await find(row.id)))
  })

  return app
}
