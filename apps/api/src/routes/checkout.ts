import { Address, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk'
import { ChainRejected, contracts, registryError } from '@swipe/chain'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Deps } from '../context.js'
import { businesses, paymentIntents } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { intentJson } from '../serialize.js'
import { registerOnChain } from './intents.js'
import { publicInvoice } from './invoices.js'

const Prepare = z.object({
  payer: z
    .string()
    .refine(
      (a) => StrKey.isValidContract(a) || StrKey.isValidEd25519PublicKey(a),
      'not an account address',
    ),
})
const Submit = z.object({ func: z.string(), auth: z.array(z.string()).min(1).max(10) })

/**
 * The hosted checkout's API. Public: anyone with the link can see what to pay and pay it.
 * Swipe sponsors the fee, but only for the exact `pay` call that settles this intent.
 */
export function checkoutRoutes(deps: Deps, takes: { naira?: boolean; crypto?: boolean } = {}) {
  const app = new Hono()

  app.get('/v1/checkout/:id', async (c) => {
    const { intent, business } = await load(deps, c.req.param('id'))
    const j = intentJson(intent)
    return c.json({
      id: j.id,
      status: liveStatus(deps, intent),
      amount: j.amount,
      amount_units: j.amount_units,
      asset: j.asset,
      token: j.token,
      description: j.description,
      items: j.items,
      pay_to: j.pay_to,
      expires_at: j.expires_at,
      paid_at: j.paid_at,
      paid_tx: j.paid_tx,
      amount_refunded: j.amount_refunded,
      business: { name: business.name, account: business.account },
      appearance: j.appearance,
      // Opened by a business's own app, which says how checkout looks or where to go next. A charge
      // made in Swipe itself says neither, and opens as Swipe's ticket.
      from_app: Boolean(j.appearance || j.success_url || j.cancel_url),
      registry: contracts.invoiceRegistry,
      invoice_id: j.invoice_id,
      // Back to the app that sent the customer here. The success page is only told once paid.
      success_url: j.status === 'paid' && j.success_url ? paidUrl(j.success_url, j.id) : null,
      cancel_url: j.cancel_url,
      // Whether the customer can pay this one in naira.
      naira: Boolean(takes.naira) && j.asset === 'USDC',
      // Or with any coin, straight to the business.
      crypto: Boolean(takes.crypto) && j.asset === 'USDC',
      // Set when this payment is an invoice: who it's billed to and what for.
      invoice: await publicInvoice(deps, intent),
    })
  })

  /** Build the payment for a payer; they sign the returned authorizations with their passkey. */
  app.post('/v1/checkout/:id/prepare', async (c) => {
    const { payer } = Prepare.parse(await c.req.json())
    const { intent, business } = await load(deps, c.req.param('id'))
    assertPayable(deps, intent)
    if (!(await registerOnChain(deps, business, intent).catch(() => false)))
      throw new ApiError(
        503,
        'not_ready',
        'This invoice is not on the network yet. Try again in a moment.',
      )
    try {
      const call = await deps.chain.preparePay(payer, {
        merchant: business.account,
        id: BigInt(intent.invoiceId),
        token: intent.token,
        amount: BigInt(intent.amount),
      })
      return c.json({ func: call.func, auth: call.auth, latest_ledger: call.latestLedger })
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
  })

  /** Submit the signed payment. The fee is sponsored. Paid status comes from the chain watcher. */
  app.post('/v1/checkout/:id/submit', async (c) => {
    const body = Submit.parse(await c.req.json())
    const { intent, business } = await load(deps, c.req.param('id'))
    assertPayable(deps, intent)

    let func: xdr.HostFunction
    let auth: xdr.SorobanAuthorizationEntry[]
    try {
      func = xdr.HostFunction.fromXdr(body.func, 'base64')
      auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
    } catch {
      throw new ApiError(400, 'invalid_xdr', 'func and auth must be base64 XDR.')
    }
    assertPaysThisIntent(func, { merchant: business.account, intent })

    try {
      const sent = await deps.chain.submitSponsored(func, auth)
      deps.poke()
      return c.json({ hash: sent.hash, status: 'submitted' }, 202)
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
  })

  return app
}

const paidUrl = (to: string, id: string) => {
  const u = new URL(to)
  u.searchParams.set('payment_intent', id)
  return u.toString()
}

type Intent = typeof paymentIntents.$inferSelect

async function load(deps: Deps, id: string) {
  const [intent] = await deps.db.select().from(paymentIntents).where(eq(paymentIntents.id, id))
  if (!intent) throw new ApiError(404, 'not_found', 'No such payment.')
  const [business] = await deps.db
    .select()
    .from(businesses)
    .where(eq(businesses.id, intent.businessId))
  if (!business) throw new ApiError(404, 'not_found', 'No such payment.')
  return { intent, business }
}

/** 'expired' as soon as the clock passes, even before anything writes it down. */
function liveStatus(deps: Deps, intent: Intent) {
  return intent.status === 'requires_payment' && deps.now() > intent.expiresAt
    ? 'expired'
    : intent.status
}

function assertPayable(deps: Deps, intent: Intent) {
  const status = liveStatus(deps, intent)
  if (status === 'paid') throw new ApiError(409, 'already_paid', 'This has already been paid.')
  if (status !== 'requires_payment') throw new ApiError(409, status, `This payment is ${status}.`)
}

/**
 * Refuse to sponsor anything except `registry.pay(payer, merchant, id, token, amount)` with this
 * intent's exact merchant, invoice id, token and amount. The payer is whoever signed.
 */
function assertPaysThisIntent(func: xdr.HostFunction, t: { merchant: string; intent: Intent }) {
  const bad = (why: string) =>
    new ApiError(400, 'wrong_call', `This is not a payment for this checkout (${why}).`)
  if (func.type !== 'hostFunctionTypeInvokeContract') throw bad('not a contract call')
  const call = func.invokeContract
  if (Address.fromScAddress(call.contractAddress).toString() !== contracts.invoiceRegistry)
    throw bad('wrong contract')
  if (String(call.functionName) !== 'pay') throw bad('wrong function')
  if (call.args.length !== 5) throw bad('wrong arguments')
  const [, merchant, id, token, amount] = call.args.map((a) => scValToNative(a)) as [
    string,
    string,
    bigint,
    string,
    bigint,
  ]
  if (merchant !== t.merchant) throw bad('wrong business')
  if (BigInt(id) !== BigInt(t.intent.invoiceId)) throw bad('wrong invoice')
  if (token !== t.intent.token) throw bad('wrong currency')
  if (BigInt(amount) !== BigInt(t.intent.amount)) throw bad('wrong amount')
}

/** A plain-words reason for a refusal from the chain. */
export function refusal(message: string): string {
  const reasons: Record<string, string> = {
    NotOpen: 'This invoice is already paid or was cancelled.',
    WrongAmount: 'The amount does not match the invoice.',
    WrongToken: 'That is the wrong currency for this invoice.',
    Expired: 'This payment link has expired.',
    NotFound: 'This invoice does not exist.',
  }
  const name = registryError(message) ?? /refused: (\w+)/.exec(message)?.[1]
  if (name && reasons[name]) return reasons[name]
  if (/balance|insufficient|#10\b/i.test(message)) return 'Not enough dollars in this account.'
  if (/Error\(Auth/.test(message)) return 'The approval was not accepted. Try again.'
  return 'The network refused this payment.'
}
