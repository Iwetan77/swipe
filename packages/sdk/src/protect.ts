import { HTTPFacilitatorClient } from '@x402/core/server'
import type { Network } from '@x402/core/types'
import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import { ExactStellarScheme } from '@x402/stellar/exact/server'
import type { MiddlewareHandler } from 'hono'
import { toBaseUnits } from './money.js'
import { challengeExpires, type MppNetwork, swipeMpp } from './mpp.js'

/** A route's price: "$0.05" or "0.05" in dollars (USDC), or an amount in USDC or EURC. */
export type RoutePrice = string | { amount: string; asset: 'USDC' | 'EURC' }

interface NetworkInfo {
  x402_network: Network
  facilitator: string
  mpp?: MppNetwork
  assets: Record<'USDC' | 'EURC', { contract: string; decimals: number }>
}

/**
 * Hono middleware that charges for a route with x402 and MPP: a request without payment gets a
 * 402 that offers both (x402's PAYMENT-REQUIRED, MPP's `WWW-Authenticate: Payment` challenge);
 * an agent pays with either, from its wallet or from a business account through a spend key.
 * Swipe settles it on Stellar with the fee sponsored, and the request goes through. The money
 * lands in the business's own account.
 */
export function protectRoute(
  opts: {
    baseUrl: string
    fetch: typeof fetch
    /** The business's account (C...), where payments land. */
    account: () => Promise<string>
    /** Signs this business's MPP challenges (see mppSecret). */
    mppSecret: string
  },
  route: string,
  price: RoutePrice,
  extra: { description?: string } = {},
): MiddlewareHandler {
  const base = opts.baseUrl.replace(/\/$/, '')
  const build = async () => {
    const res = await opts.fetch(`${base}/v1/network`)
    if (!res.ok) throw new Error(`Swipe API: HTTP ${res.status} for /v1/network`)
    const net = (await res.json()) as NetworkInfo
    const p =
      typeof price === 'string'
        ? { amount: price.replace(/^\$/, ''), asset: 'USDC' as const }
        : price
    const asset = net.assets[p.asset]
    const payTo = await opts.account()
    const mpp = net.mpp
      ? swipeMpp({
          base,
          fetch: opts.fetch,
          mpp: net.mpp,
          currency: asset.contract,
          recipient: payTo,
          decimals: asset.decimals,
          secretKey: opts.mppSecret,
        })
      : null
    const server = new x402ResourceServer(
      new HTTPFacilitatorClient({ url: `${base}${net.facilitator}` }),
    ).register(net.x402_network, new ExactStellarScheme())
    const x402 = paymentMiddleware(
      {
        [route]: {
          accepts: {
            scheme: 'exact',
            network: net.x402_network,
            payTo,
            price: {
              asset: asset.contract,
              amount: toBaseUnits(p.amount, asset.decimals).toString(),
            },
            maxTimeoutSeconds: 120,
          },
          description: extra.description,
        },
      },
      server,
    )
    return { x402, mpp, amount: p.amount }
  }
  let ready: ReturnType<typeof build> | null = null
  return async (c, next) => {
    ready ??= build().catch((err) => {
      ready = null
      throw err
    })
    const { x402, mpp, amount } = await ready
    if (!mpp) return x402(c, next)
    const charge = mpp.charge({
      amount,
      description: extra.description,
      expires: challengeExpires(),
    })

    // Paid with MPP: Swipe settles it, then the route runs and the receipt rides on its answer.
    if (/^Payment\s/i.test(c.req.header('authorization') ?? '')) {
      const result = await charge(c.req.raw)
      if (result.status === 402) return result.challenge
      await next()
      c.res = result.withReceipt(c.res)
      return
    }
    // An MPP client says so up front (Accept-Payment): it gets MPP's challenge alone, since some
    // MPP clients read every 402 header and stop at an x402 offer for a network they don't know.
    if (acceptsStellarCharge(c.req.header('accept-payment'))) {
      const offer = await charge(c.req.raw)
      if (offer.status === 402) return offer.challenge
    }
    // Paid with x402, or not paid yet: x402 answers; an unpaid 402 also carries MPP's challenge.
    const out = await x402(c, next)
    const res = out instanceof Response ? out : c.res
    if (res.status !== 402) return out
    const offer = await charge(c.req.raw)
    if (offer.status !== 402) return out
    const headers = new Headers(res.headers)
    for (const [k, v] of offer.challenge.headers)
      if (k.toLowerCase() === 'www-authenticate') headers.append(k, v)
    const both = new Response(res.body, { status: 402, headers })
    if (out instanceof Response) return both
    c.res = both
  }
}

/**
 * Whether an `Accept-Payment` header (MPP) takes the `stellar` method's `charge` intent. The most
 * specific entry decides, so `stellar/charge;q=0` opts out even beside a wildcard.
 */
export function acceptsStellarCharge(header: string | undefined): boolean {
  if (!header) return false
  let best: { specificity: number; q: number } | null = null
  for (const part of header.split(',')) {
    const [kind = '', ...params] = part.trim().split(';')
    const [method = '', intent = ''] = kind.trim().split('/')
    if (!(method === 'stellar' || method === '*') || !(intent === 'charge' || intent === '*'))
      continue
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
    const entry = {
      specificity: (method === 'stellar' ? 2 : 0) + (intent === 'charge' ? 1 : 0),
      q: q === undefined ? 1 : Number(q.slice(2)),
    }
    if (!best || entry.specificity > best.specificity) best = entry
  }
  return best !== null && best.q > 0
}
