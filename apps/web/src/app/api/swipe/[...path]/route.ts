import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { API_URL, SESSION_COOKIE } from '@/lib/server'

/*
 * Every API call from the pages goes through here. The browser never holds the business's
 * secret key: this handler adds it from the httpOnly session cookie. Public endpoints
 * (checkout, relay, faucet) pass through the same way, without a key.
 */

const PASS_HEADERS = ['content-type', 'idempotency-key', 'accept', 'last-event-id']

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params
  if (path[0] !== 'v1') return Response.json({ error: { code: 'not_found' } }, { status: 404 })
  const url = new URL(req.url)
  const headers = new Headers()
  for (const h of PASS_HEADERS) {
    const v = req.headers.get(h)
    if (v) headers.set(h, v)
  }
  const key = (await cookies()).get(SESSION_COOKIE)?.value
  if (key) headers.set('authorization', `Bearer ${key}`)
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) headers.set('x-forwarded-for', fwd)

  let upstream: Response
  try {
    upstream = await fetch(`${API_URL}/${path.join('/')}${url.search}`, {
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
