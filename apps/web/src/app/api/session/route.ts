import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import { API_URL, SESSION_COOKIE, sessionCookie } from '@/lib/server'

/*
 * The owner's session. Registering a business (or signing in with an existing secret key)
 * stores that key in an httpOnly cookie; the API proxy reads it from there.
 */

const secure = (req: NextRequest) => new URL(req.url).protocol === 'https:'

async function business(key: string) {
  const res = await fetch(`${API_URL}/v1/business`, {
    headers: { authorization: `Bearer ${key}` },
    cache: 'no-store',
  })
  return res.ok ? ((await res.json()) as Record<string, unknown>) : null
}

export async function GET() {
  const key = (await cookies()).get(SESSION_COOKIE)?.value
  const b = key ? await business(key).catch(() => null) : null
  return b
    ? Response.json({ business: b })
    : Response.json({ error: { code: 'signed_out' } }, { status: 401 })
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    name?: string
    account?: string
    api_key?: string
  }
  const jar = await cookies()

  if (body.api_key) {
    const b = await business(body.api_key).catch(() => null)
    if (!b)
      return Response.json(
        { error: { code: 'bad_key', message: 'That key is not a Swipe business key.' } },
        { status: 401 },
      )
    jar.set(sessionCookie(body.api_key, secure(req)))
    return Response.json({ business: b })
  }

  const res = await fetch(`${API_URL}/v1/businesses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: body.name, account: body.account }),
  })
  const json = (await res.json()) as { api_key?: string }
  if (!res.ok || !json.api_key) return Response.json(json, { status: res.status })
  jar.set(sessionCookie(json.api_key, secure(req)))
  return Response.json(json, { status: 201 })
}

export async function DELETE() {
  ;(await cookies()).delete(SESSION_COOKIE)
  return new Response(null, { status: 204 })
}
