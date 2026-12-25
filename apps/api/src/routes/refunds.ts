import { StrKey, xdr } from '@stellar/stellar-sdk'
import { ChainRejected, contracts, isSend, Unconfirmed } from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness, requireOwnKey } from '../auth.js'
import { config, sponsorKeypair } from '../config.js'
import type { Deps, Env } from '../context.js'
import { chainPayments, paymentIntents, refunds } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId, sha256 } from '../ids.js'
import { readRecipient } from '../recipient.js'
import {
  finishRefund,
  moveRefund,
  type RefundRow,
  refreshRefund,
  releaseRefund,
} from '../refunds.js'
import { refundJson } from '../serialize.js'
import { refusal } from './checkout.js'
import { stableJson } from './intents.js'

/*
 * Refunds. The money is in the business's own account, so only its owner's passkey can send it
 * back. An app can ask for a refund, and that is all it can do: it cannot say where the money
 * goes, and nothing moves until the owner swipes.
 */

const Create = z.object({
  payment_intent: z.string().max(60),
  /** Decimal, e.g. "2.50". Everything that is left, when it isn't given. */
  amount: z.string().optional(),
  /** An extra payment to return (its event_id), when the customer sent money twice. */
  payment: z.string().max(120).optional(),
  reason: z.string().trim().max(200).optional(),
})
const Prepare = z.object({ to: z.string().trim().max(120).optional() })
const Signed = z.object({ func: z.string(), auth: z.array(z.string()).max(10) })
const STATUSES = ['requested', 'sending', 'refunded', 'canceled'] as const

type Intent = typeof paymentIntents.$inferSelect

export function refundRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/refunds', requireBusiness(deps))
  app.use('/v1/refunds/*', requireBusiness(deps))

  const find = async (businessId: string, id: string) => {
    const [found] = await deps.db
      .select({ refund: refunds, intent: paymentIntents })
      .from(refunds)
      .innerJoin(paymentIntents, eq(paymentIntents.id, refunds.intentId))
      .where(and(eq(refunds.id, id), eq(refunds.businessId, businessId)))
    if (!found) throw new ApiError(404, 'not_found', 'No such refund.')
    return found
  }

  /** What was paid: the charge itself, or one extra payment that came with it. */
  const paidWith = async (intent: Intent, eventId: string | null) => {
    if (eventId === null) {
      if (intent.status !== 'paid')
        throw new ApiError(409, 'not_paid', 'This charge hasn’t been paid.')
      return { amount: BigInt(intent.amount), token: intent.token, from: intent.payer }
    }
    const [p] = await deps.db
      .select()
      .from(chainPayments)
      .where(and(eq(chainPayments.eventId, eventId), eq(chainPayments.intentId, intent.id)))
    if (!p || p.outcome === 'settled')
      throw new ApiError(404, 'no_such_payment', 'That is not an extra payment on this charge.')
    return { amount: BigInt(p.amount), token: p.token, from: p.from }
  }

  /**
   * The account the money came from, when it can go straight back. Null when it can't: the
   * customer paid in naira or a coin (Swipe passed the dollars on), or from an exchange, which
   * would not know whose they are.
   */
  const cameFrom = async (intent: Intent, eventId: string | null) => {
    const { from } = await paidWith(intent, eventId)
    if (!from || (eventId === null && intent.settledBy)) return null
    if (config.sponsorSecret && from === sponsorKeypair().publicKey()) return null
    if (StrKey.isValidEd25519PublicKey(from)) {
      const them = await deps.chain.classicRecipient(from)
      if (!them.exists || them.needsMemo) return null
    }
    return from
  }

  /** Ask for a refund. Moves nothing: the owner approves it. */
  app.post('/v1/refunds', async (c) => {
    const business = c.get('business')
    const key = c.req.header('idempotency-key')?.trim()
    if (!key || key.length > 200)
      throw new ApiError(
        400,
        'idempotency_key_required',
        'Send an Idempotency-Key header (up to 200 characters).',
      )
    const body = Create.parse(await c.req.json())
    const requestHash = sha256(stableJson(body))
    const [intent] = await deps.db
      .select()
      .from(paymentIntents)
      .where(
        and(eq(paymentIntents.id, body.payment_intent), eq(paymentIntents.businessId, business.id)),
      )
    if (!intent) throw new ApiError(404, 'not_found', 'No such payment intent.')

    const replay = async () => {
      const [seen] = await deps.db
        .select()
        .from(refunds)
        .where(and(eq(refunds.businessId, business.id), eq(refunds.idempotencyKey, key)))
      if (!seen) return null
      if (seen.requestHash !== requestHash)
        throw new ApiError(
          409,
          'idempotency_key_reused',
          'This Idempotency-Key was used with a different request.',
        )
      c.header('Idempotent-Replayed', 'true')
      return c.json(refundJson(seen), 200)
    }
    const before = await replay()
    if (before) return before

    const eventId = body.payment ?? null
    const paid = await paidWith(intent, eventId)
    if (paid.token !== contracts.usdc && paid.token !== contracts.eurc)
      throw new ApiError(422, 'other_coin', 'Swipe can only send back dollars and euros.')
    let asked: bigint | null = null
    if (body.amount !== undefined) {
      try {
        asked = toBaseUnits(body.amount)
      } catch {
        throw new ApiError(400, 'invalid_amount', `"${body.amount}" is not an amount like 12.50.`)
      }
      if (asked <= 0n) throw new ApiError(400, 'invalid_amount', 'Refund more than zero.')
    }

    const now = deps.now()
    const row: RefundRow = {
      id: newId('re'),
      businessId: business.id,
      intentId: intent.id,
      eventId,
      token: paid.token,
      amount: '0',
      reason: body.reason || null,
      status: 'requested',
      to: null,
      signed: null,
      tx: null,
      problem: null,
      idempotencyKey: key,
      requestHash,
      createdAt: now,
      updatedAt: now,
      refundedAt: null,
    }
    const made = open(row, paid.amount, asked)
    if (made === 'seen') {
      const now = await replay()
      if (now) return now
    } else if (made !== 'made') {
      const left = `${paid.token === intent.token && intent.asset === 'EURC' ? '€' : '$'}${fromBaseUnits(made)}`
      throw new ApiError(
        409,
        'too_much',
        made > 0n
          ? `Only ${left} of this payment is left to refund.`
          : 'All of this payment is already refunded, or waiting to be.',
      )
    }
    const saved = (await find(business.id, row.id)).refund
    deps.publish(business.id, { type: 'refund.requested', data: refundJson(saved) })
    return c.json(refundJson(saved), 201)
  })

  /**
   * Write a refund down only if the payment has that much left. In one step, so two requests at
   * once can't both take the last of it. Returns what is left when it doesn't fit.
   */
  function open(row: RefundRow, paid: bigint, asked: bigint | null): 'made' | 'seen' | bigint {
    const { sqlite } = deps.db
    sqlite.exec('BEGIN IMMEDIATE')
    try {
      const seen = sqlite
        .prepare('SELECT 1 FROM refunds WHERE business_id = ? AND idempotency_key = ?')
        .get(row.businessId, row.idempotencyKey)
      const others = sqlite
        .prepare(
          `SELECT amount FROM refunds WHERE intent_id = ? AND event_id IS ? AND status != 'canceled'`,
        )
        .all(row.intentId, row.eventId) as { amount: string }[]
      const left = paid - others.reduce((sum, r) => sum + BigInt(r.amount), 0n)
      const amount = asked ?? left
      const fits = !seen && amount > 0n && amount <= left
      if (fits)
        sqlite
          .prepare(
            `INSERT INTO refunds (id, business_id, intent_id, event_id, token, amount, reason, status,
               idempotency_key, request_hash, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)`,
          )
          .run(
            row.id,
            row.businessId,
            row.intentId,
            row.eventId,
            row.token,
            amount.toString(),
            row.reason,
            row.idempotencyKey,
            row.requestHash,
            row.createdAt,
            row.updatedAt,
          )
      sqlite.exec('COMMIT')
      return seen ? 'seen' : fits ? 'made' : left
    } catch (err) {
      sqlite.exec('ROLLBACK')
      throw err
    }
  }

  app.get('/v1/refunds', async (c) => {
    const intent = c.req.query('payment_intent')
    const status = STATUSES.find((s) => s === c.req.query('status'))
    const rows = await deps.db
      .select()
      .from(refunds)
      .where(
        and(
          eq(refunds.businessId, c.get('business').id),
          intent ? eq(refunds.intentId, intent) : undefined,
          status ? eq(refunds.status, status) : undefined,
        ),
      )
      .orderBy(desc(refunds.createdAt))
      .limit(100)
    const now = await Promise.all(rows.map((r) => refreshRefund(deps, r)))
    return c.json({ object: 'list', data: now.map(refundJson) })
  })

  /** One refund, and whether it can go straight back to whoever paid. */
  app.get('/v1/refunds/:id', async (c) => {
    const { refund, intent } = await find(c.get('business').id, c.req.param('id'))
    const now = await refreshRefund(deps, refund)
    return c.json({
      ...refundJson(now),
      came_from: now.status === 'requested' ? await cameFrom(intent, now.eventId) : null,
    })
  })

  app.post('/v1/refunds/:id/cancel', async (c) => {
    const { refund } = await find(c.get('business').id, c.req.param('id'))
    if (refund.status === 'canceled') return c.json(refundJson(refund))
    const done =
      refund.status === 'requested' ? await moveRefund(deps, refund, { status: 'canceled' }) : null
    if (!done)
      throw new ApiError(409, 'not_open', 'This refund is already on its way; it can’t be stopped.')
    deps.publish(refund.businessId, { type: 'refund.canceled', data: refundJson(done) })
    return c.json(refundJson(done))
  })

  /** The transfer for the owner to sign, back to whoever paid or to the address the owner gives. */
  app.post('/v1/refunds/:id/prepare', requireOwnKey, async (c) => {
    const business = c.get('business')
    const { refund, intent } = await find(business.id, c.req.param('id'))
    const body = Prepare.parse(await c.req.json().catch(() => ({})))
    if (refund.status !== 'requested')
      throw new ApiError(409, 'not_open', 'This refund has already been dealt with.')
    let to = body.to || null
    if (to) {
      if ((await readRecipient(deps, to)).account === business.account)
        throw new ApiError(422, 'same_account', 'That is your own account.')
    } else to = await cameFrom(intent, refund.eventId)
    if (!to)
      throw new ApiError(
        422,
        'needs_address',
        'This money can’t go straight back to where it came from. Ask your customer for their Swipe or Stellar address.',
      )
    let call: Awaited<ReturnType<typeof deps.chain.prepareSend>>
    try {
      call = await deps.chain.prepareSend({
        from: business.account,
        to,
        amount: BigInt(refund.amount),
        token: refund.token,
      })
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
    const ready = await moveRefund(deps, refund, { to, problem: null })
    if (!ready) throw new ApiError(409, 'not_open', 'This refund has already been dealt with.')
    return c.json({
      ...refundJson(ready),
      func: call.func,
      auth: call.auth,
      latest_ledger: call.latestLedger,
    })
  })

  /** The owner has signed: send exactly this refund, once. */
  app.post('/v1/refunds/:id/submit', requireOwnKey, async (c) => {
    const business = c.get('business')
    const { refund } = await find(business.id, c.req.param('id'))
    const body = Signed.parse(await c.req.json())
    let func: xdr.HostFunction
    let auth: xdr.SorobanAuthorizationEntry[]
    try {
      func = xdr.HostFunction.fromXdr(body.func, 'base64')
      auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
    } catch {
      throw new ApiError(400, 'invalid_xdr', 'func and auth must be base64 XDR.')
    }
    const { to, token } = refund
    const amount = BigInt(refund.amount)
    if (!to || !isSend(func, auth, { from: business.account, to, amount, token }))
      throw new ApiError(422, 'mismatch', 'That is not this refund. Nothing was sent.')
    if (refund.status !== 'requested') return c.json(refundJson(await refreshRefund(deps, refund)))
    const mine = await moveRefund(deps, refund, {
      status: 'sending',
      problem: null,
      signed: JSON.stringify({ func: body.func, auth: body.auth, at: deps.now() }),
    })
    if (!mine) return c.json(refundJson((await find(business.id, refund.id)).refund))
    try {
      const sent = await deps.chain.submitSponsored(func, auth)
      return c.json(refundJson(await finishRefund(deps, mine, sent.hash)))
    } catch (err) {
      if (err instanceof ChainRejected) {
        const why = refusal(err.message)
        await releaseRefund(deps, mine, why)
        throw new ApiError(422, 'refused', why)
      }
      // It may still land. `refreshRefund` asks the chain until it knows.
      if (!(err instanceof Unconfirmed)) throw err
      return c.json(refundJson((await moveRefund(deps, mine, { tx: err.hash })) ?? mine))
    }
  })

  return app
}
