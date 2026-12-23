import { createHmac, timingSafeEqual } from 'node:crypto'
import { isMainnet } from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import { config } from '../config.js'
import type { Deps, Env } from '../context.js'
import { dayaFits } from '../daya-client.js'
import { cashOuts, kv, nairaPayments } from '../db/index.js'
import { ApiError, onError } from '../errors.js'
import { newId } from '../ids.js'
import { type DayaDepositIn, nairaState } from '../naira/daya.js'
import { applyNaira } from '../naira/worker.js'
import { dayaOffRamp, dayaWebhook } from '../offramp/daya.js'
import { OffRampError, type OffRampProvider } from '../offramp/provider.js'
import { sandboxOffRamp } from '../offramp/sandbox.js'

/*
 * Cash-out: USDC to naira in a Nigerian bank, through an off-ramp provider. With Daya set up in
 * the environment it is Daya; otherwise the sandbox, which runs the same steps and moves nothing.
 */

/** Daya when every setting it needs is there, the sandbox otherwise. */
export function pickOffRamp(now: () => number): OffRampProvider {
  const d = config.daya
  if (dayaFits(d) && d.customerId && d.chain) return dayaOffRamp(d)
  return sandboxOffRamp(now)
}

const Account = z.object({
  bank_code: z.string().trim().min(2).max(12),
  account_number: z
    .string()
    .trim()
    .regex(/^\d{10}$/, 'A Nigerian account number has 10 digits.'),
})
const Amount = z.object({ amount: z.string().trim() })
const Create = Account.extend(Amount.shape)

type Row = typeof cashOuts.$inferSelect

const iso = (ms: number) => new Date(ms).toISOString()

function cashOutJson(r: Row) {
  return {
    id: r.id,
    object: 'cash_out' as const,
    provider: r.provider,
    live: r.live,
    state: r.state,
    usdc: r.usdc,
    ngn: r.ngn,
    rate: r.rate,
    fee_ngn: r.feeNgn,
    bank: { code: r.bankCode, name: r.bankName },
    account_number: `••••••${r.accountNumber.slice(-4)}`,
    account_name: r.accountName,
    deposit: { address: r.depositAddress, chain: r.depositChain },
    created_at: iso(r.createdAt),
    updated_at: iso(r.updatedAt),
  }
}

/** A provider refusal becomes an API error; anything else is ours. */
async function asked<T>(p: Promise<T>): Promise<T> {
  try {
    return await p
  } catch (err) {
    if (err instanceof OffRampError) throw new ApiError(err.status, 'offramp_refused', err.message)
    throw err
  }
}

/** A USDC amount as a clean decimal string ("12.5"), above zero. */
function usdcAmount(amount: string): string {
  let units: bigint
  try {
    units = toBaseUnits(amount.replace(/^\$|,/g, ''))
  } catch {
    throw new ApiError(400, 'invalid_amount', `"${amount}" is not an amount like 12.50.`)
  }
  if (units <= 0n) throw new ApiError(400, 'invalid_amount', 'Cash out more than zero.')
  return fromBaseUnits(units)
}

export function cashOutRoutes(
  deps: Deps,
  provider: OffRampProvider = pickOffRamp(deps.now),
  // Not on mainnet yet: Swipe can't move the dollars from Stellar to where Daya takes them, and an
  // example cash-out must never sit next to real money.
  available = !isMainnet,
) {
  const app = new Hono<Env>()
  app.use('/v1/cash_outs', requireBusiness(deps))
  app.use('/v1/cash_outs/*', requireBusiness(deps))
  if (!available)
    app.post('/v1/cash_outs/*', () => {
      throw new ApiError(503, 'cash_out_unavailable', 'Cash-out to a bank is not available yet.')
    })

  const bankName = async (code: string) => {
    const bank = (await asked(provider.banks())).find((b) => b.code === code)
    if (!bank) throw new ApiError(404, 'no_such_bank', 'No bank has that code.')
    return bank.name
  }

  /** Ask the provider where a cash-out stands, and remember it. Paid and failed are final. */
  const refresh = async (r: Row): Promise<Row> => {
    if (r.state === 'paid' || r.state === 'failed') return r
    const state = await provider.state(r.ref).catch(() => r.state)
    if (state === r.state) return r
    const next = { state, updatedAt: deps.now() }
    await deps.db.update(cashOuts).set(next).where(eq(cashOuts.id, r.id))
    return { ...r, ...next }
  }

  app.get('/v1/cash_outs/provider', (c) =>
    c.json({ name: provider.name, live: provider.live, available }),
  )

  app.get('/v1/cash_outs/banks', async (c) =>
    c.json({ object: 'list', data: await asked(provider.banks()) }),
  )

  /** Who holds this account: shown before any money moves. */
  app.post('/v1/cash_outs/resolve', async (c) => {
    const body = Account.parse(await c.req.json())
    const [name, account_name] = await Promise.all([
      bankName(body.bank_code),
      asked(provider.resolveAccount(body.bank_code, body.account_number)),
    ])
    return c.json({ bank: { code: body.bank_code, name }, account_name })
  })

  /** How much naira this USDC would be. Moves nothing. */
  app.post('/v1/cash_outs/quote', async (c) => {
    const { amount } = Amount.parse(await c.req.json())
    const q = await asked(provider.quote(usdcAmount(amount)))
    return c.json({ ...q, provider: provider.name, live: provider.live })
  })

  /** Start a cash-out. Needs an Idempotency-Key: a retry never starts a second one. */
  app.post('/v1/cash_outs', async (c) => {
    const business = c.get('business')
    requireActive(business)
    const key = c.req.header('idempotency-key')?.trim()
    if (!key || key.length > 200)
      throw new ApiError(
        400,
        'idempotency_key_required',
        'Send an Idempotency-Key header (up to 200 characters).',
      )
    const [seen] = await deps.db
      .select()
      .from(cashOuts)
      .where(and(eq(cashOuts.businessId, business.id), eq(cashOuts.idempotencyKey, key)))
    if (seen) {
      c.header('Idempotent-Replayed', 'true')
      return c.json(cashOutJson(seen))
    }
    const body = Create.parse(await c.req.json())
    const usdc = usdcAmount(body.amount)
    const [name, accountName, quote] = await Promise.all([
      bankName(body.bank_code),
      asked(provider.resolveAccount(body.bank_code, body.account_number)),
      asked(provider.quote(usdc)),
    ])
    const started = await asked(
      provider.start({
        usdc,
        bankCode: body.bank_code,
        accountNumber: body.account_number,
        // Per business, so two businesses' keys never collide at the provider.
        idempotencyKey: `${business.id}:${key}`,
      }),
    )
    const now = deps.now()
    const row: Row = {
      id: newId('co'),
      businessId: business.id,
      provider: provider.name,
      live: provider.live,
      ref: started.ref,
      usdc,
      ngn: quote.ngn,
      rate: quote.rate,
      feeNgn: quote.fee_ngn,
      bankCode: body.bank_code,
      bankName: name,
      accountNumber: body.account_number,
      accountName,
      state: started.state,
      depositAddress: started.deposit_address,
      depositChain: started.deposit_chain,
      idempotencyKey: key,
      createdAt: now,
      updatedAt: now,
    }
    await deps.db.insert(cashOuts).values(row)
    return c.json(cashOutJson(row), 201)
  })

  app.get('/v1/cash_outs', async (c) => {
    const business = c.get('business')
    const rows = await deps.db
      .select()
      .from(cashOuts)
      .where(eq(cashOuts.businessId, business.id))
      .orderBy(desc(cashOuts.createdAt))
      .limit(50)
    return c.json({ object: 'list', data: (await Promise.all(rows.map(refresh))).map(cashOutJson) })
  })

  app.get('/v1/cash_outs/:id', async (c) => {
    const business = c.get('business')
    const [row] = await deps.db
      .select()
      .from(cashOuts)
      .where(and(eq(cashOuts.id, c.req.param('id')), eq(cashOuts.businessId, business.id)))
    if (!row) throw new ApiError(404, 'not_found', 'No such cash-out.')
    return c.json(cashOutJson(await refresh(row)))
  })

  return app
}

/** Is this Daya's signature on this body? Lowercase hex HMAC-SHA256 with the webhook secret. */
export function dayaSigned(raw: string, signature: string | undefined, secret: string): boolean {
  if (!secret || !signature) return false
  const want = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'))
  const got = Buffer.from(signature.trim().toLowerCase())
  return want.length === got.length && timingSafeEqual(want, got)
}

/** Daya tells Swipe a deposit moved on. Unsigned or replayed events change nothing. */
export function dayaWebhookRoutes(deps: Deps, secret = config.daya.webhookSecret) {
  const app = new Hono()
  app.onError(onError)
  app.post('/v1/webhooks/daya', async (c) => {
    const raw = await c.req.text()
    if (!dayaSigned(raw, c.req.header('x-daya-signature'), secret))
      throw new ApiError(401, 'bad_signature', 'This webhook is not signed by Daya.')
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      throw new ApiError(400, 'invalid_json', 'The body is not JSON.')
    }
    const e = dayaWebhook(body)
    if (!e) return c.json({ ok: true, ignored: true })
    const seenKey = `daya-event:${e.eventId}`
    const [seen] = await deps.db.select().from(kv).where(eq(kv.key, seenKey))
    if (seen) return c.json({ ok: true, duplicate: true })
    // Written down only once the news itself is saved, so a failure here is sent again.
    const done = async () => {
      await deps.db
        .insert(kv)
        .values({ key: seenKey, value: String(deps.now()) })
        .onConflictDoNothing()
      return c.json({ ok: true })
    }
    // The same webhook carries both directions: a customer's naira coming in, or a cash-out.
    const [paying] = await deps.db
      .select({ id: nairaPayments.id })
      .from(nairaPayments)
      .where(and(eq(nairaPayments.provider, 'daya'), eq(nairaPayments.ref, e.ref)))
    if (paying) {
      await applyNaira(deps, paying.id, nairaState((body as { data?: DayaDepositIn }).data))
      return done()
    }
    const [row] = await deps.db
      .select()
      .from(cashOuts)
      .where(and(eq(cashOuts.provider, 'daya'), eq(cashOuts.ref, e.ref)))
    // Final states stay final: a late "processing" never undoes "paid".
    if (row && row.state !== 'paid' && row.state !== 'failed')
      await deps.db
        .update(cashOuts)
        .set({ state: e.state, updatedAt: deps.now() })
        .where(eq(cashOuts.id, row.id))
    return done()
  })
  return app
}
