import { NETWORK_COOKIE, type NetworkName } from '@swipe/chain/browser'
import { cookies } from 'next/headers'
import type { NextRequest } from 'next/server'
import {
  apiUrlFor,
  asNetwork,
  chosenNetwork,
  fromOwnPage,
  notFromHere,
  sessionCookieName,
} from '@/lib/server'

/*
 * The network switch in Settings. A network can be chosen when this web server reaches a Swipe
 * API running on it, that API has Swipe's contracts deployed, and the browser has an RPC for it.
 * The choice is a plain cookie: the pages read it to pick their chain settings.
 */

export type NetworkStatus = {
  name: NetworkName
  ready: boolean
  /** Why it can't be chosen yet, in words for the owner. */
  reason?: string
  /** Whether this browser is already signed in to a business on it. */
  signed_in: boolean
}

const RPC: Record<NetworkName, string | undefined> = {
  testnet: 'default',
  mainnet: process.env.NEXT_PUBLIC_STELLAR_RPC_URL_MAINNET,
}

async function status(name: NetworkName): Promise<NetworkStatus> {
  const signed_in = Boolean((await cookies()).get(sessionCookieName(name))?.value)
  const url = apiUrlFor(name)
  const no = (reason: string) => ({ name, ready: false, reason, signed_in })
  if (!url) return no(`No Swipe API for ${name} is set up on this server.`)
  if (!RPC[name]) return no(`No ${name} RPC is set for the web app.`)
  try {
    const res = await fetch(`${url}/v1/network`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    })
    if (!res.ok) return no(`The ${name} API answered ${res.status}.`)
    const info = (await res.json()) as {
      network?: string
      ready?: boolean
      missing_contracts?: string[]
    }
    if (info.network !== name) return no(`The API set up for ${name} runs on ${info.network}.`)
    if (info.ready === false)
      return no(
        `Swipe's contracts are not deployed on ${name} yet (${info.missing_contracts?.join(', ')}).`,
      )
    return { name, ready: true, signed_in }
  } catch {
    return no(`The ${name} API is not answering.`)
  }
}

export async function GET() {
  const [testnet, mainnet] = await Promise.all([status('testnet'), status('mainnet')])
  return Response.json({ current: await chosenNetwork(), networks: [testnet, mainnet] })
}

export async function POST(req: NextRequest) {
  if (!fromOwnPage(req)) return notFromHere()
  const body = (await req.json().catch(() => ({}))) as { network?: unknown }
  const name = asNetwork(body.network)
  if (!name)
    return Response.json(
      { error: { code: 'bad_network', message: 'Choose testnet or mainnet.' } },
      { status: 400 },
    )
  const s = await status(name)
  if (!s.ready)
    return Response.json(
      { error: { code: 'network_not_ready', message: s.reason } },
      { status: 409 },
    )
  ;(await cookies()).set({
    name: NETWORK_COOKIE,
    value: name,
    sameSite: 'lax',
    secure: new URL(req.url).protocol === 'https:',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  })
  return Response.json({ current: name, signed_in: s.signed_in })
}

export const dynamic = 'force-dynamic'
