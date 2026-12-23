import 'server-only'
import type { NetworkName } from '@swipe/chain/browser'
import { defaultNetwork } from '@swipe/chain/browser'
import { apiUrlFor, asNetwork, visitorHeaders } from './server'

/** Send a request on to the Swipe API and stream its answer back, with only the headers named. */
export async function forward(
  req: Request,
  to: { network: NetworkName; path: string; headers: Headers; back: string[] },
): Promise<Response> {
  // The API limits by visitor, not by this server. It believes the address only with the secret.
  for (const [k, v] of Object.entries(visitorHeaders(req))) to.headers.set(k, v)
  const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  let upstream: Response
  try {
    upstream = await fetch(`${apiUrlFor(to.network)}${to.path}${new URL(req.url).search}`, {
      method: req.method,
      headers: to.headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      signal: req.signal,
      cache: 'no-store',
    })
  } catch {
    return Response.json(
      { error: { code: 'api_unreachable', message: 'Swipe is not reachable right now.' } },
      { status: 502 },
    )
  }
  const out = pick(upstream.headers, ['content-type', 'idempotent-replayed', ...to.back])
  out.set('cache-control', 'no-store')
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

export function pick(from: Headers, names: string[]): Headers {
  const out = new Headers()
  for (const h of names) {
    const v = from.get(h)
    if (v) out.set(h, v)
  }
  return out
}

const PUBLIC_IN = [
  'authorization',
  'content-type',
  'idempotency-key',
  'accept',
  'last-event-id',
  'x-daya-signature',
  'origin',
  'access-control-request-method',
  'access-control-request-headers',
]
const PUBLIC_BACK = [
  'access-control-allow-origin',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-expose-headers',
  'vary',
]

/**
 * The public API, on the site's own address: the SDK, the CLI, agents and Daya's webhooks call
 * /v1, /x402 and /health here and never learn where the API really runs. The signed-in browser's
 * cookie is not used: a caller here is only who its Authorization header says it is.
 */
export function publicApi(req: Request): Promise<Response> {
  const headers = pick(req.headers, PUBLIC_IN)
  // Live keys belong to mainnet businesses, so they find the mainnet API by themselves.
  const named =
    asNetwork(req.headers.get('x-swipe-network')) ??
    (/^Bearer sk_live_/i.test(headers.get('authorization') ?? '') ? 'mainnet' : undefined)
  const network = named && apiUrlFor(named) ? named : defaultNetwork
  return forward(req, { network, path: new URL(req.url).pathname, headers, back: PUBLIC_BACK })
}
