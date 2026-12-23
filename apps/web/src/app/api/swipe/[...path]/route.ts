import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { apiUrlFor, requestNetwork, sessionCookieName, visitorHeaders } from '@/lib/server'

/*
 * Every API call from the pages goes through here. The browser never holds the business's
 * secret key: this handler adds it from the httpOnly session cookie. Public endpoints
 * (checkout, relay, faucet) pass through the same way, without a key.
 */

const PASS_HEADERS = ['content-type', 'idempotency-key', 'accept', 'last-event-id']
// x-swipe-network only picks the API here; it is not sent on.

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params
  if (path[0] !== 'v1') return Response.json({ error: { code: 'not_found' } }, { status: 404 })
  const url = new URL(req.url)
  const headers = new Headers()
  for (const h of PASS_HEADERS) {
    const v = req.headers.get(h)
    if (v) headers.set(h, v)
  }
  const net = await requestNetwork(req)
  const key = (await cookies()).get(sessionCookieName(net))?.value
  if (key) headers.set('authorization', `Bearer ${key}`)
  // The API limits by visitor, not by this server. It believes the address only with the secret.
  for (const [k, v] of Object.entries(visitorHeaders(req))) headers.set(k, v)

  let upstream: Response
  try {
    upstream = await fetch(`${apiUrlFor(net)}/${path.join('/')}${url.search}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
      signal: req.signal,
      cache: 'no-store',
    })
  } catch {
    return Response.json(
      { error: { code: 'api_unreachable', message: 'Swipe is not reachable right now.' } },
      { status: 502 },
    )
  }
  const out = new Headers()
  for (const h of ['content-type', 'idempotent-replayed']) {
    const v = upstream.headers.get(h)
    if (v) out.set(h, v)
  }
  out.set('cache-control', 'no-store')
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

export const GET = forward
export const POST = forward
export const PATCH = forward
export const DELETE = forward
export const dynamic = 'force-dynamic'
// The live tape is one long response. When the host ends it, the browser reconnects by itself.
export const maxDuration = 300
