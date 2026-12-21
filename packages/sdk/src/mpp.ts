import { createHash } from 'node:crypto'
import { charge } from '@stellar/mpp/charge'
import { Expires, Method, Receipt } from 'mppx'
import { Mppx } from 'mppx/server'
import { toBaseUnits } from './money.js'

/*
 * MPP (the Machine Payments Protocol, mpp.dev) for Swipe merchants: the `stellar` method's
 * `charge` intent (draft-stellar-charge-00), in sponsored pull mode. The payer signs a token
 * transfer to the business's account; the merchant's server hands it to Swipe, which runs the
 * same checks as its x402 facilitator and submits it with the network fee paid. Any MPP client
 * for Stellar can pay; so can a Swipe key paying from a business smart account, which the stock
 * server in @stellar/mpp turns away (it verifies plain accounts only).
 */

export interface MppNetwork {
  network: string
  settle: string
}

/**
 * The challenge-signing secret for a business's MPP routes, derived from its API key: stable
 * across restarts, different for every business, never the key itself.
 */
export const mppSecret = (apiKey: string) =>
  createHash('sha256').update(`swipe-mpp:${apiKey}`).digest('hex')

export interface SwipeMppOptions {
  /** Swipe's API base URL. */
  base: string
  fetch: typeof fetch
  mpp: MppNetwork
  /** The token contract (USDC or EURC) and the business's account. */
  currency: string
  recipient: string
  decimals: number
  /** Signs this business's challenges; see mppSecret. */
  secretKey: string
}

/** The `stellar` charge method, settled through Swipe. */
function swipeStellarCharge(o: SwipeMppOptions) {
  return Method.toServer(charge, {
    defaults: { currency: o.currency, recipient: o.recipient },
    request({ request }) {
      return {
        ...request,
        amount: toBaseUnits(request.amount, o.decimals).toString(),
        methodDetails: {
          network: o.mpp.network,
          feePayer: true,
          credentialTypes: ['transaction'],
        },
      }
    },
    async verify({ credential }) {
      const payload = credential.payload
      if (payload.type !== 'transaction')
        throw new Error('Swipe pays the fee, so it takes the signed transaction (pull mode) only.')
      const r = credential.challenge.request
      const res = await o.fetch(`${o.base}${o.mpp.settle}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          transaction: payload.transaction,
          amount: r.amount,
          currency: r.currency,
          recipient: r.recipient,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        reference?: string
        error?: { message?: string }
      } | null
      if (!res.ok || !body?.reference)
        throw new Error(body?.error?.message ?? `Swipe could not settle it (HTTP ${res.status}).`)
      return Receipt.from({
        method: 'stellar',
        reference: body.reference,
        status: 'success',
        timestamp: new Date().toISOString(),
      })
    },
  })
}

/**
 * How long a challenge stays open. A payer signs its authorization until the challenge lapses,
 * and Swipe accepts authorizations up to five minutes out, so this stays well inside that.
 */
export const challengeExpires = () => Expires.minutes(2)

/** What a route needs from an MPP server: a challenge, or the paid request with its receipt. */
export interface MppCharger {
  charge(o: {
    amount: string
    description?: string
    /** When the challenge lapses (RFC 3339). */
    expires?: string
  }): (
    request: Request,
  ) => Promise<
    | { status: 402; challenge: Response }
    | { status: 200; withReceipt(response: Response): Response }
  >
}

/** An MPP server for one business: challenges signed with its secret, charges settled by Swipe. */
export function swipeMpp(o: SwipeMppOptions): MppCharger {
  const server: unknown = Mppx.create({
    realm: 'swipe',
    secretKey: o.secretKey,
    methods: [swipeStellarCharge(o)],
  })
  return server as MppCharger
}
