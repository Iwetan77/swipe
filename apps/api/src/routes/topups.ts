import { isMainnet, smartAccounts } from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import { config, sponsorKeypair } from '../config.js'
import type { Deps } from '../context.js'
import { kv, topups } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import type { NairaProvider } from '../naira/provider.js'
import { OffRampError } from '../offramp/provider.js'
import { rateLimit } from '../relay.js'
import { nearTopups } from '../topup/near.js'
import { practiceTopups } from '../topup/practice.js'
import type { TopupProvider } from '../topup/provider.js'
import { applyTopup, type TopupRow } from '../topup/worker.js'

/*
 * Add money to a Swipe account: any crypto, or naira by bank transfer. Public, like the checkout:
 * anyone may add money to any Swipe account, and nobody can take any out here.
 */

const DOLLAR = 10_000_000n
/** Pretend money pays out real test dollars from Swipe's balance, so there is only so much. */
const PRACTICE_PER_DAY = 1_000n * DOLLAR
const LEAST = DOLLAR
const MOST = { live: 1_000n * DOLLAR, practice: 50n * DOLLAR }

/** NEAR Intents when it is set up on mainnet; practice on testnet; otherwise nothing. */
export function pickTopups(now: () => number): TopupProvider | null {
  if (!isMainnet) return practiceTopups(now)
  const { apiKey, refundAccount } = config.near
  if (!refundAccount || !config.sponsorSecret) return null
  return nearTopups({ apiKey, refundAccount, recipient: sponsorKeypair().publicKey() }, { now })
}

const Account = z.string().regex(/^C[A-Z2-7]{55}$/, 'That is not a Swipe account.')
const Create = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('crypto'),
    account: Account,
    amount: z.string().trim(),
    coin: z.string().min(1).max(200),
  }),
  z.object({ method: z.literal('naira'), account: Account, amount: z.string().trim() }),
])

export function topupJson(r: TopupRow) {
  return {
    id: r.id,
    object: 'topup' as const,
    account: r.account,
    method: r.method,
    status: r.status,
    /** false: no real money goes in. */
    live: r.live,
    /** Dollars expected; once credited, dollars added. */
    amount: fromBaseUnits(BigInt(r.units)),
    ...(JSON.parse(r.details) as Record<string, unknown>),
    credit_tx: r.creditTx,
    expires_at: new Date(r.expiresAt).toISOString(),
  }
}

export function topupRoutes(deps: Deps, crypto: TopupProvider | null, naira: NairaProvider | null) {
  const app = new Hono()
  const openLimit = rateLimit(30, 60 * 60_000, deps.now)
  const simulateLimit = rateLimit(20, 60 * 60_000, deps.now)

  const asked = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p
    } catch (err) {
      if (err instanceof OffRampError) throw new ApiError(err.status, 'topup_refused', err.message)
      throw err
    }
  }
  const find = async (id: string) => {
    const [row] = await deps.db.select().from(topups).where(eq(topups.id, id))
    if (!row) throw new ApiError(404, 'not_found', 'No such top-up.')
    return row
  }
  const swipeAccount = async (account: string) => {
    if ((await deps.chain.contractWasm(account)) !== smartAccounts.accountWasmHash)
      throw new ApiError(404, 'not_a_swipe_account', 'There is no Swipe account at that address.')
  }

  /** What an account holds. The chain shows this to anyone. */
  app.get('/v1/accounts/:account/balance', async (c) => {
    const account = Account.parse(c.req.param('account'))
    const units = await deps.chain.usdcOf(account)
    return c.json({ account, asset: 'USDC', amount: fromBaseUnits(units), units: String(units) })
  })

  /** The coins a top-up can be made with, the most used first. */
  app.get('/v1/topups/coins', async (c) =>
    c.json({
      data: crypto ? await asked(crypto.coins()) : [],
      naira: naira !== null,
      min: fromBaseUnits(LEAST),
      max: fromBaseUnits(crypto?.live ? MOST.live : MOST.practice),
    }),
  )

  app.post('/v1/topups', async (c) => {
    openLimit(clientIp(c))
    const body = Create.parse(await c.req.json())
    const provider = body.method === 'crypto' ? crypto : naira
    if (!provider)
      throw new ApiError(503, 'topup_unavailable', 'Adding money this way is not available yet.')
    let units: bigint
    try {
      units = toBaseUnits(body.amount)
    } catch {
      throw new ApiError(400, 'invalid_amount', `"${body.amount}" is not an amount like 12.50.`)
    }
    const most = provider.live ? MOST.live : MOST.practice
    if (units < LEAST || units > most)
      throw new ApiError(
        422,
        'amount_out_of_range',
        `Add between $${fromBaseUnits(LEAST)} and $${fromBaseUnits(most)} at a time.`,
      )
    await swipeAccount(body.account)

    const id = newId('tu')
    const now = deps.now()
    const base = {
      id,
      account: body.account,
      method: body.method,
      live: provider.live,
      status: 'waiting' as const,
      creditTx: null,
      createdAt: now,
      updatedAt: now,
    }
    let row: TopupRow
    if (body.method === 'naira') {
      const bank = naira as NairaProvider
      const a = await asked(bank.open({ units, idempotencyKey: `topup:${id}` }))
      row = {
        ...base,
        provider: bank.name,
        ref: a.ref,
        memo: null,
        units: units.toString(),
        expiresAt: a.expiresAt,
        details: JSON.stringify({
          ngn: a.ngn,
          rate: a.rate,
          fee_ngn: a.feeNgn,
          bank: {
            name: a.bankName,
            account_number: a.accountNumber,
            account_name: a.accountName,
          },
        }),
      }
    } else {
      const service = crypto as TopupProvider
      const coin = (await asked(service.coins())).find((x) => x.id === body.coin)
      if (!coin) throw new ApiError(404, 'no_such_coin', 'That coin is not on the list.')
      const a = await asked(service.open({ coin, usd: Number(fromBaseUnits(units)) }))
      row = {
        ...base,
        provider: service.name,
        ref: a.address,
        memo: a.memo,
        units: a.units.toString(),
        expiresAt: a.expiresAt,
        details: JSON.stringify({
          coin: {
            symbol: coin.symbol,
            chain: coin.chain,
            network: coin.network,
            logo: coin.logo,
          },
          send: a.send,
          address: a.address,
          memo: a.memo,
          seconds: a.seconds,
        }),
      }
    }
    await deps.db.insert(topups).values(row)
    return c.json(topupJson(row), 201)
  })

  app.get('/v1/topups/:id', async (c) => c.json(topupJson(await find(c.req.param('id')))))

  /** Where no real money moves: stand in for the person sending it. */
  app.post('/v1/topups/:id/simulate', async (c) => {
    simulateLimit(clientIp(c))
    const row = await find(c.req.param('id'))
    if (row.live)
      throw new ApiError(404, 'not_found', 'Send the money from your own wallet or bank.')
    if (row.status !== 'waiting') return c.json(topupJson(row))
    if (deps.now() > row.expiresAt)
      throw new ApiError(409, 'expired', 'This has closed. Start again to get a new one.')
    const units = BigInt(row.units)
    const day = `topup.day:${new Date(deps.now()).toISOString().slice(0, 10)}`
    const [spent] = await deps.db.select().from(kv).where(eq(kv.key, day))
    if (BigInt(spent?.value ?? 0) + units > PRACTICE_PER_DAY)
      throw new ApiError(429, 'topups_used_up', 'Top-ups are used up for today. Try tomorrow.')
    await deps.db
      .insert(kv)
      .values({ key: day, value: units.toString() })
      .onConflictDoUpdate({
        target: kv.key,
        set: {
          value: sql`CAST(CAST(${kv.value} AS INTEGER) + CAST(${units.toString()} AS INTEGER) AS TEXT)`,
        },
      })
    // Daya's own sandbox plays the bank; the worker then hears it from Daya.
    if (row.provider === 'daya' && naira?.simulate) await asked(naira.simulate(row.ref))
    else await applyTopup(deps, row.id, { status: 'crediting', units })
    return c.json(topupJson(await find(row.id)))
  })

  return app
}
