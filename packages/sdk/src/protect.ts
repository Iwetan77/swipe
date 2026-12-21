import { HTTPFacilitatorClient } from '@x402/core/server'
import type { Network } from '@x402/core/types'
import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import { ExactStellarScheme } from '@x402/stellar/exact/server'
import type { MiddlewareHandler } from 'hono'
import { toBaseUnits } from './money.js'

/** A route's price: "$0.05" or "0.05" in dollars (USDC), or an amount in USDC or EURC. */
export type RoutePrice = string | { amount: string; asset: 'USDC' | 'EURC' }

interface NetworkInfo {
  x402_network: Network
  facilitator: string
  assets: Record<'USDC' | 'EURC', { contract: string; decimals: number }>
}

/**
 * Hono middleware that charges for a route with x402: a request without payment gets a 402 with
 * the price; an agent pays from its wallet (or a business account through a spend key), Swipe's
 * facilitator settles it on Stellar with the fee sponsored, and the request goes through. The
 * money lands in the business's own account.
 */
export function protectRoute(
  opts: {
    baseUrl: string
    fetch: typeof fetch
    /** The business's account (C...), where payments land. */
    account: () => Promise<string>
  },
  route: string,
  price: RoutePrice,
  extra: { description?: string } = {},
): MiddlewareHandler {
  const base = opts.baseUrl.replace(/\/$/, '')
  let ready: Promise<MiddlewareHandler> | null = null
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
    const server = new x402ResourceServer(
      new HTTPFacilitatorClient({ url: `${base}${net.facilitator}` }),
    ).register(net.x402_network, new ExactStellarScheme())
    return paymentMiddleware(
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
  }
  return async (c, next) => {
    ready ??= build().catch((err) => {
      ready = null
      throw err
    })
    return (await ready)(c, next)
  }
}
