import { Address, xdr } from '@stellar/stellar-sdk'
import { contracts, inTurn, missingContracts, network, x402Network } from '@swipe/chain'
import { x402Facilitator } from '@x402/core/facilitator'
import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from '@x402/core/types'
import { createEd25519Signer } from '@x402/stellar'
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator'
import { desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import { config, sponsorKeypair } from '../config.js'
import type { Deps } from '../context.js'
import { businesses } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { rateLimit } from '../relay.js'

/** The part of an x402 facilitator these routes use; tests pass a fake. */
export interface Facilitator {
  getSupported(): ReturnType<x402Facilitator['getSupported']> | SupportedResponse
  verify(payload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>
  settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>
}

/**
 * Swipe's x402 facilitator: checks an agent's signed payment and submits it, paying the network
 * fee from Swipe's sponsor account. The payer can be any Stellar account, a smart account
 * paying with a spend key included (its policy decides on-chain).
 */
export function liveFacilitator(): Facilitator {
  const signer = createEd25519Signer(config.sponsorSecret, x402Network)
  const scheme = new ExactStellarScheme([signer], {
    rpcConfig: { url: network.rpcUrl },
    // A smart account's payment runs its auth check and spend policy, which costs more than a
    // plain account's (the library's default ceiling is 0.005 XLM). Swipe sponsors up to this.
    maxTransactionFeeStroops: Number(process.env.X402_MAX_FEE_STROOPS ?? 10_000_000),
  })
  allowPolicyEvents(scheme)
  const facilitator = new x402Facilitator().register(x402Network, scheme)
  // The library sends from the sponsor account itself, so it takes its turn with the rest.
  const settle = facilitator.settle.bind(facilitator)
  facilitator.settle = (...payment) =>
    inTurn(sponsorKeypair().publicKey(), () => settle(...payment))
  return facilitator
}

type EventCheck = (events: unknown[], from: string, ...rest: unknown[]) => unknown

/**
 * The library accepts a payment only if its single contract event is the token's `transfer`.
 * A smart account paying with a spend key also runs Swipe's spend policy, which records the
 * payment (`key_spent`), so that rule would turn every key payment away. Events from the payer's
 * own account and from Swipe's spend policy are set aside before the check; the token's events
 * must still be exactly one transfer of the exact amount to the exact payee.
 * (`validateSimulationEvents` is the library's own check, in @x402/stellar 2.34.0, pinned.)
 */
function allowPolicyEvents(scheme: ExactStellarScheme) {
  const s = scheme as unknown as { validateSimulationEvents: EventCheck }
  const check = s.validateSimulationEvents.bind(scheme)
  s.validateSimulationEvents = (events, from, ...rest) =>
    check(
      events.filter((ev) => {
        const id = (ev as { event?: { contractId?: Buffer | null } }).event?.contractId
        if (!id) return true
        const emitter = Address.fromScAddress(xdr.ScAddress.scAddressTypeContract(id as never))
        const who = emitter.toString()
        return who !== from && who !== contracts.spendPolicy
      }),
      from,
      ...rest,
    )
}

const Body = z.object({
  x402Version: z.number().int(),
  paymentPayload: z.record(z.string(), z.unknown()),
  paymentRequirements: z.object({
    scheme: z.string(),
    network: z.string(),
    asset: z.string(),
    amount: z.string(),
    payTo: z.string(),
    maxTimeoutSeconds: z.number(),
    extra: z.record(z.string(), z.unknown()).optional(),
  }),
})

/**
 * The facilitator endpoints the x402 libraries call (`/verify`, `/settle`, `/supported`). Swipe
 * sponsors fees only for payments to a Swipe business, in USDC or EURC, on Swipe's network:
 * it isn't a free relay for anyone's x402 traffic.
 */
export function x402Routes(deps: Deps, make: () => Facilitator = liveFacilitator) {
  const app = new Hono()
  let facilitator: Facilitator | null = null
  const get = () => {
    facilitator ??= make()
    return facilitator
  }
  const limit = rateLimit(120, 60 * 60_000, deps.now)

  /** Swipe sponsors only payments to a Swipe business, in USDC or EURC, on its own network. */
  const merchantFor = async (r: { network: string; asset: string; payTo: string }) => {
    if (r.network !== x402Network)
      throw new ApiError(400, 'wrong_network', `This facilitator settles on ${x402Network} only.`)
    if (r.asset !== contracts.usdc && r.asset !== contracts.eurc)
      throw new ApiError(400, 'wrong_asset', 'Swipe settles USDC and EURC only.')
    const [merchant] = await deps.db
      .select({ id: businesses.id })
      .from(businesses)
      .where(eq(businesses.account, r.payTo))
      // A business that proved the account is its own comes before any that only claimed it.
      .orderBy(desc(businesses.invoicingRuleId))
      .limit(1)
    if (!merchant)
      throw new ApiError(
        403,
        'not_a_swipe_business',
        'Swipe sponsors payments to Swipe business accounts only.',
      )
    return merchant.id
  }

  const check = async (c: { req: { json(): Promise<unknown> } }) => {
    const body = Body.parse(await c.req.json())
    const r = body.paymentRequirements
    return {
      merchant: await merchantFor(r),
      payload: body.paymentPayload as unknown as PaymentPayload,
      requirements: r as PaymentRequirements,
    }
  }

  /** What a merchant's middleware needs to price a route: the network and the token contracts. */
  app.get('/v1/network', (c) =>
    c.json({
      network: network.name,
      // Ready once Swipe's own contracts are deployed here; the web app's Settings reads it.
      ready: missingContracts().length === 0,
      missing_contracts: missingContracts(),
      x402_network: x402Network,
      facilitator: '/x402/facilitator',
      mpp: { network: x402Network, settle: '/v1/mpp/settle' },
      assets: {
        USDC: { contract: contracts.usdc, decimals: 7 },
        EURC: { contract: contracts.eurc, decimals: 7 },
      },
    }),
  )

  app.get('/x402/facilitator/supported', (c) => c.json(get().getSupported()))

  app.post('/x402/facilitator/verify', async (c) => {
    limit(clientIp(c))
    const { payload, requirements } = await check(c)
    const result = await get().verify(payload, requirements)
    if (!result.isValid)
      console.warn(`x402 verify refused: ${result.invalidReason} ${result.invalidMessage ?? ''}`)
    return c.json(result)
  })

  app.post('/x402/facilitator/settle', async (c) => {
    limit(clientIp(c))
    const { merchant, payload, requirements } = await check(c)
    const result = await get().settle(payload, requirements)
    if (!result.success)
      console.warn(`x402 settle failed: ${result.errorReason} ${result.errorMessage ?? ''}`)
    if (result.success) {
      deps.publish(merchant, {
        type: 'payment.x402',
        data: {
          amount_units: requirements.amount,
          asset: requirements.asset === contracts.eurc ? 'EURC' : 'USDC',
          payer: result.payer ?? null,
          tx: result.transaction,
        },
      })
      deps.poke()
    }
    return c.json(result)
  })

  /**
   * MPP (the Machine Payments Protocol), `stellar` method, `charge` intent, sponsored pull mode:
   * the payer signs a token transfer's authorization on a transaction with a placeholder source,
   * and the merchant's server hands it here. It is the same signed transfer an x402 `exact`
   * payment carries, so it goes through the same checks (exact asset, amount and payee; the
   * payer's authorization run on-chain, a smart account's spend policy included) and Swipe
   * submits it with its sponsor paying the fee.
   */
  app.post('/v1/mpp/settle', async (c) => {
    limit(clientIp(c))
    const b = MppSettle.parse(await c.req.json())
    const requirements: PaymentRequirements = {
      scheme: 'exact',
      network: x402Network,
      asset: b.currency,
      amount: b.amount,
      payTo: b.recipient,
      maxTimeoutSeconds: MPP_TIMEOUT_SECONDS,
      extra: { areFeesSponsored: true },
    }
    const merchant = await merchantFor(requirements)
    const payload: PaymentPayload = {
      x402Version: 2,
      accepted: requirements,
      payload: { transaction: b.transaction },
    }
    const verified = await get().verify(payload, requirements)
    if (!verified.isValid)
      throw new ApiError(
        402,
        'payment_refused',
        `The payment was refused: ${verified.invalidReason}${verified.invalidMessage ? ` (${verified.invalidMessage})` : ''}.`,
      )
    const settled = await get().settle(payload, requirements)
    if (!settled.success)
      throw new ApiError(
        402,
        'payment_failed',
        `The payment did not go through: ${settled.errorReason}${settled.errorMessage ? ` (${settled.errorMessage})` : ''}.`,
      )
    deps.publish(merchant, {
      type: 'payment.mpp',
      data: {
        amount_units: b.amount,
        asset: b.currency === contracts.eurc ? 'EURC' : 'USDC',
        payer: settled.payer ?? null,
        tx: settled.transaction,
      },
    })
    deps.poke()
    return c.json({ reference: settled.transaction, payer: settled.payer ?? null })
  })

  return app
}

/** How long a payer's signed MPP authorization may stay valid, in seconds. */
const MPP_TIMEOUT_SECONDS = 300

const MppSettle = z.object({
  /** The signed transaction (base64 XDR) from the MPP credential's payload. */
  transaction: z.string().min(1).max(20_000),
  /** From the MPP challenge's request: base units, the token contract, the payee. */
  amount: z.string().regex(/^\d+$/),
  currency: z.string(),
  recipient: z.string(),
})
