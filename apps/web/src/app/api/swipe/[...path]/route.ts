import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { forward, pick } from '@/lib/forward'
import { requestNetwork, sessionCookieName } from '@/lib/server'

/*
 * Every API call from the pages goes through here. The browser never holds the business's
 * secret key: this handler adds it from the httpOnly session cookie. Public endpoints
 * (checkout, relay, faucet) pass through the same way, without a key.
 */

const PASS_HEADERS = ['content-type', 'idempotency-key', 'accept', 'last-event-id']
// x-swipe-network only picks the API here; it is not sent on.

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params
  if (path[0] !== 'v1') return Response.json({ error: { code: 'not_found' } }, { status: 404 })
  const headers = pick(req.headers, PASS_HEADERS)
  const network = await requestNetwork(req)
  const key = (await cookies()).get(sessionCookieName(network))?.value
  if (key) headers.set('authorization', `Bearer ${key}`)
  return forward(req, { network, path: `/${path.join('/')}`, headers, back: [] })
}

export const GET = handle
export const POST = handle
export const PATCH = handle
export const DELETE = handle
export const dynamic = 'force-dynamic'
// The live tape is one long response. When the host ends it, the browser reconnects by itself.
export const maxDuration = 300
