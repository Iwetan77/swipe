import { createHash } from 'node:crypto'
import { xdr } from '@stellar/stellar-sdk'
import {
  ChainRejected,
  isMainnet,
  isSend,
  payToAddress,
  smartAccounts,
  Unconfirmed,
} from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import { config, sponsorKeypair } from '../config.js'
import type { Deps } from '../context.js'
import { withdrawals } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import { OffRampError, type OffRampProvider } from '../offramp/provider.js'
import { sandboxOffRamp } from '../offramp/sandbox.js'
import { rateLimit } from '../relay.js'
import { practiceTopups } from '../topup/practice.js'
import type { Coin, TopupProvider } from '../topup/provider.js'
import { addressOn, canCheck } from '../withdraw/addresses.js'
import { refusal } from './checkout.js'

/*
 * Withdraw from a Swipe account to a Nigerian bank, or to a wallet on another network. The dollars
 * leave the account for Swipe's own, in a transfer its owner signs with their passkey and that
 * carries this withdrawal's number. What is not built yet is the second half: the bank and the
 * other networks are stand-ins, `preview` says so on every answer, and on mainnet all of it is off.
 */

const DOLLAR = 10_000_000n
const LEAST = DOLLAR
const MOST = 10_000n * DOLLAR
const OPEN_MS = 10 * 60_000
/** How long the stand-in takes to "deliver". */
const DELIVER_MS = 12_000
/** After this the network can no longer take a transaction it hasn't already. */
const GONE_MS = 3 * 60_000
/** Sending takes less than this. One that is still going after it may have lost its answer. */
const SLOW_MS = 90_000

export interface WithdrawSetup {
  coins: TopupProvider
  bank: OffRampProvider
  /** Swipe's Stellar account, which the dollars go into. */
  into: string
}

/** The stand-ins on testnet, nothing on mainnet. */
export function pickWithdraw(now: () => number): WithdrawSetup | null {
  if (isMainnet || !config.sponsorSecret) return null
  return {
    coins: practiceTopups(now),
    bank: sandboxOffRamp(now),
    into: sponsorKeypair().publicKey(),
  }
}

const Account = z.string().regex(/^C[A-Z2-7]{55}$/, 'That is not a Swipe account.')
const Bank = z.object({
  bank_code: z.string().trim().min(2).max(12),
  account_number: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'A Nigerian account number has 10 digits.'),
})
const Amount = z.string().trim()
const Create = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('crypto'),
    account: Account,
    amount: Amount,
    coin: z.string().min(1).max(200),
    address: z.string().max(400),
  }),
  z.object({ method: z.literal('bank'), account: Account, amount: Amount }).extend(Bank.shape),
])
const Signed = z.object({ func: z.string(), auth: z.array(z.string()).length(1) })

type Row = typeof withdrawals.$inferSelect

/** The number a withdrawal's transfer carries on the chain. */
const numberOf = (id: string) =>
  createHash('sha256').update(`withdrawal:${id}`).digest().readBigUInt64BE()

/** Dollars as a coin amount, rounded down: never promises more than it's worth. */
export function coinFor(usd: number, coin: Pick<Coin, 'price' | 'decimals'>): string {
  const n = usd / coin.price
  const places = Math.min(coin.decimals, Math.max(2, 6 - Math.ceil(Math.log10(n))))
  const unit = 10 ** places
  return (Math.floor(n * unit + 1e-9) / unit).toFixed(places).replace(/\.?0+$/, '')
}

export function withdrawalJson(r: Row) {
  return {
    id: r.id,
    object: 'withdrawal' as const,
    account: r.account,
    method: r.method,
    status: r.status,
    /** true: the dollars leave, and nothing reaches the bank or the other network. */
    preview: !r.live,
    amount: fromBaseUnits(BigInt(r.units)),
    ...(JSON.parse(r.details) as Record<string, unknown>),
    tx: r.tx,
  }
}

export function withdrawalRoutes(deps: Deps, setup: WithdrawSetup | null) {
  const app = new Hono()
  const openLimit = rateLimit(30, 60 * 60_000, deps.now)
  const lookLimit = rateLimit(120, 60 * 60_000, deps.now)

  const asked = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p
    } catch (err) {
      if (err instanceof OffRampError)
        throw new ApiError(err.status, 'withdrawal_refused', err.message)
      throw err
    }
  }
  const on = (): WithdrawSetup => {
    if (!setup)
      throw new ApiError(503, 'withdrawal_unavailable', 'Withdrawing this way isn’t available yet.')
    return setup
  }
  const read = (amount: string) => {
    let units: bigint
    try {
      units = toBaseUnits(amount)
    } catch {
      throw new ApiError(400, 'invalid_amount', `"${amount}" is not an amount like 12.50.`)
    }
    if (units < LEAST || units > MOST)
      throw new ApiError(
        422,
        'amount_out_of_range',
        `Withdraw between $${fromBaseUnits(LEAST)} and $${Number(fromBaseUnits(MOST)).toLocaleString('en-US')} at a time.`,
      )
    return units
  }
  const coinsOn = async (s: WithdrawSetup) =>
    (await asked(s.coins.coins())).filter((c) => canCheck(c.network))

  const find = async (id: string) => {
    const [row] = await deps.db.select().from(withdrawals).where(eq(withdrawals.id, id))
    if (!row) throw new ApiError(404, 'not_found', 'No such withdrawal.')
    return row
  }
  /** Move a withdrawal on, only from the state it was read in: two requests can't both do it. */
  const move = async (row: Row, to: Partial<Row>): Promise<Row | null> => {
    const next = { ...to, updatedAt: deps.now() }
    const done = await deps.db
      .update(withdrawals)
      .set(next)
      .where(and(eq(withdrawals.id, row.id), eq(withdrawals.status, row.status)))
      .returning()
    return done[0] ?? null
  }

  /**
   * It was handed to the network and nothing came back, not even a hash. The chain knows: either
   * it carried this exact signed transfer, or the approval has run out and it never will.
   */
  const lookUp = async (row: Row, age: number): Promise<Row> => {
    if (!row.signed || age < SLOW_MS) return row
    const { func, auth } = JSON.parse(row.signed) as { func: string; auth: string[] }
    let tx: string | null
    try {
      tx = await deps.chain.findSend(
        xdr.HostFunction.fromXdr(func, 'base64'),
        auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
        row.createdAt,
      )
    } catch (err) {
      console.warn(`withdrawal ${row.id}: not looked up: ${(err as Error).message}`)
      return row
    }
    if (tx) return (await move(row, { status: 'sent', tx })) ?? find(row.id)
    if (age > OPEN_MS) return (await move(row, { status: 'failed' })) ?? find(row.id)
    return row
  }

  /** Where it stands now. What was left unsure is settled by asking the chain. */
  const refresh = async (row: Row): Promise<Row> => {
    const age = deps.now() - row.updatedAt
    if (row.status === 'sending') {
      if (!row.tx) return lookUp(row, age)
      const state = await deps.chain.txState(row.tx)
      if (state === 'success') return (await move(row, { status: 'sent' })) ?? find(row.id)
      if (state === 'failed' || (state === 'unknown' && age > GONE_MS))
        return (await move(row, { status: 'failed' })) ?? find(row.id)
      return row
    }
    if (row.status === 'sent' && !row.live && age > DELIVER_MS)
      return (await move(row, { status: 'done' })) ?? find(row.id)
    return row
  }

  /** What there is to choose from. Empty where withdrawing this way isn't available. */
  app.get('/v1/withdrawals/options', async (c) => {
    const [coins, banks] = setup
      ? await Promise.all([coinsOn(setup), asked(setup.bank.banks())])
      : [[], []]
    return c.json({
      available: setup !== null,
      preview: true,
      coins,
      banks,
      min: fromBaseUnits(LEAST),
      max: fromBaseUnits(MOST),
    })
  })

  /** Whose bank account that is: shown before any money moves. */
  app.post('/v1/withdrawals/bank', async (c) => {
    lookLimit(clientIp(c))
    const s = on()
    const b = Bank.parse(await c.req.json())
    return c.json({
      account_name: await asked(s.bank.resolveAccount(b.bank_code, b.account_number)),
    })
  })

  /** How much naira these dollars would be. */
  app.post('/v1/withdrawals/naira', async (c) => {
    lookLimit(clientIp(c))
    const s = on()
    const { amount } = z.object({ amount: Amount }).parse(await c.req.json())
    const q = await asked(s.bank.quote(fromBaseUnits(read(amount))))
    return c.json({ ngn: q.ngn, rate: q.rate, fee_ngn: q.fee_ngn })
  })

  /** Open a withdrawal, and build the transfer for the account's owner to sign. Moves nothing. */
  app.post('/v1/withdrawals', async (c) => {
    openLimit(clientIp(c))
    const s = on()
    const body = Create.parse(await c.req.json())
    const units = read(body.amount)
    if ((await deps.chain.contractWasm(body.account)) !== smartAccounts.accountWasmHash)
      throw new ApiError(404, 'not_a_swipe_account', 'There is no Swipe account at that address.')

    let details: Record<string, unknown>
    if (body.method === 'crypto') {
      const coin = (await coinsOn(s)).find((x) => x.id === body.coin)
      if (!coin) throw new ApiError(404, 'no_such_coin', 'That coin is not on the list.')
      details = {
        coin: { symbol: coin.symbol, chain: coin.chain, network: coin.network, logo: coin.logo },
        address: addressOn(coin.network, coin.chain, body.address),
        gets: coinFor(Number(fromBaseUnits(units)), coin),
      }
    } else {
      const bank = (await asked(s.bank.banks())).find((b) => b.code === body.bank_code)
      if (!bank) throw new ApiError(404, 'no_such_bank', 'No bank has that code.')
      const [name, q] = await Promise.all([
        asked(s.bank.resolveAccount(body.bank_code, body.account_number)),
        asked(s.bank.quote(fromBaseUnits(units))),
      ])
      details = {
        bank: {
          name: bank.name,
          account_number: `••••••${body.account_number.slice(-4)}`,
          account_name: name,
        },
        ngn: q.ngn,
      }
    }

    const id = newId('wd')
    const payTo = payToAddress(s.into, numberOf(id))
    let call: { func: string; auth: string[]; latestLedger: number }
    try {
      call = await deps.chain.prepareSend({ from: body.account, to: payTo, amount: units })
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
    const now = deps.now()
    const row: Row = {
      id,
      account: body.account,
      method: body.method,
      live: false,
      payTo,
      details: JSON.stringify(details),
      units: units.toString(),
      signed: null,
      status: 'waiting',
      tx: null,
      expiresAt: now + OPEN_MS,
      createdAt: now,
      updatedAt: now,
    }
    await deps.db.insert(withdrawals).values(row)
    return c.json(
      {
        ...withdrawalJson(row),
        pay_to: payTo,
        func: call.func,
        auth: call.auth,
        latest_ledger: call.latestLedger,
      },
      201,
    )
  })

  app.get('/v1/withdrawals/:id', async (c) =>
    c.json(withdrawalJson(await refresh(await find(c.req.param('id'))))),
  )

  /** The owner has signed: send exactly this withdrawal's transfer, once. */
  app.post('/v1/withdrawals/:id/submit', async (c) => {
    const row = await find(c.req.param('id'))
    const body = Signed.parse(await c.req.json())
    let func: xdr.HostFunction
    let auth: xdr.SorobanAuthorizationEntry[]
    try {
      func = xdr.HostFunction.fromXdr(body.func, 'base64')
      auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
    } catch {
      throw new ApiError(400, 'invalid_xdr', 'func and auth must be base64 XDR.')
    }
    if (!isSend(func, auth, { from: row.account, to: row.payTo, amount: BigInt(row.units) }))
      throw new ApiError(422, 'mismatch', 'That is not this withdrawal. Nothing was sent.')
    if (row.status !== 'waiting') return c.json(withdrawalJson(await refresh(row)))
    if (deps.now() > row.expiresAt)
      throw new ApiError(409, 'expired', 'This has closed. Start again.')
    const mine = await move(row, {
      status: 'sending',
      signed: JSON.stringify({ func: body.func, auth: body.auth }),
    })
    if (!mine) return c.json(withdrawalJson(await find(row.id)))
    try {
      const sent = await deps.chain.submitSponsored(func, auth)
      return c.json(withdrawalJson((await move(mine, { status: 'sent', tx: sent.hash })) ?? mine))
    } catch (err) {
      if (err instanceof ChainRejected) {
        await move(mine, { status: 'failed' })
        throw new ApiError(422, 'refused', refusal(err.message))
      }
      // It may still land. Its hash is kept, and `refresh` asks the chain.
      const kept = await move(mine, { tx: err instanceof Unconfirmed ? err.hash : null })
      if (err instanceof Unconfirmed) return c.json(withdrawalJson(kept ?? mine))
      throw err
    }
  })

  return app
}
