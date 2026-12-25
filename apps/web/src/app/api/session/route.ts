import type { NetworkName } from '@swipe/chain/browser'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import {
  apiUrlFor,
  chosenNetwork,
  fromOwnPage,
  notFromHere,
  sessionCookie,
  sessionCookieName,
  visitorHeaders,
} from '@/lib/server'

/*
 * The owner's session. Registering a business (or signing in with an existing secret key)
 * stores that key in an httpOnly cookie; the API proxy reads it from there.
 */

const secure = (req: NextRequest) => new URL(req.url).protocol === 'https:'

/** The business a key belongs to; null when Swipe says it's nobody's. Throws when it can't say. */
async function business(net: NetworkName, key: string) {
  const res = await fetch(`${apiUrlFor(net)}/v1/business`, {
    headers: { authorization: `Bearer ${key}` },
    cache: 'no-store',
  })
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`the API answered ${res.status}`)
  return (await res.json()) as Record<string, unknown>
}

/** Not reaching Swipe says nothing about who is signed in, so it must never read as signed out. */
const unreachable = () =>
  Response.json(
    {
      error: {
        code: 'unreachable',
        message: 'We can’t reach Swipe right now. Try again in a moment.',
      },
    },
    { status: 503 },
  )

export async function GET(req: NextRequest) {
  const net = await chosenNetwork()
  const jar = await cookies()
  const key = jar.get(sessionCookieName(net))?.value
  let b: Record<string, unknown> | null = null
  try {
    if (key) b = await business(net, key)
  } catch {
    return unreachable()
  }
  // Each visit starts the thirty days again, so an owner who keeps coming is never signed out.
  if (b && key) jar.set(sessionCookie(net, key, secure(req)))
  return b
    ? Response.json({ business: b })
    : Response.json({ error: { code: 'signed_out' } }, { status: 401 })
}

export async function POST(req: NextRequest) {
  if (!fromOwnPage(req)) return notFromHere()
  const body = (await req.json().catch(() => ({}))) as {
    name?: string
    account?: string
    api_key?: string
  }
  const jar = await cookies()
  const net = await chosenNetwork()

  if (body.api_key) {
    let b: Record<string, unknown> | null
    try {
      b = await business(net, body.api_key)
    } catch {
      return unreachable()
    }
    if (!b)
      return Response.json(
        { error: { code: 'bad_key', message: 'That key is not a Swipe business key.' } },
        { status: 401 },
      )
    jar.set(sessionCookie(net, body.api_key, secure(req)))
    return Response.json({ business: b })
  }

  let res: Response
  let json: { api_key?: string }
  try {
    res = await fetch(`${apiUrlFor(net)}/v1/businesses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...visitorHeaders(req) },
      body: JSON.stringify({ name: body.name, account: body.account }),
    })
    json = (await res.json()) as { api_key?: string }
  } catch {
    return unreachable()
  }
  if (!res.ok || !json.api_key) return Response.json(json, { status: res.status })
  jar.set(sessionCookie(net, json.api_key, secure(req)))
  return Response.json(json, { status: 201 })
}

export async function DELETE() {
  ;(await cookies()).delete(sessionCookieName(await chosenNetwork()))
  return new Response(null, { status: 204 })
}
