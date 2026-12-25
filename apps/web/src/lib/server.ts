import 'server-only'
import { defaultNetwork, NETWORK_COOKIE, type NetworkName } from '@swipe/chain/browser'
import { cookies } from 'next/headers'

/** Where the Swipe API for the web server's own network runs. Never shown to anyone. */
const API_URL = (process.env.API_URL ?? 'http://localhost:8787').replace(/\/+$/, '')

/** The API's address for the world: this site's own, or on a laptop the API's. */
export const PUBLIC_API_URL = process.env.WEB_URL?.startsWith('https://')
  ? process.env.WEB_URL.replace(/\/$/, '')
  : API_URL

/** Shared with the API: proves the visitor address this server passes on is real. */
const PROXY_SECRET = process.env.PROXY_SECRET ?? ''

/** A visitor's address, as headers the API believes. */
export function visitorHeaders(req: Request): Record<string, string> {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (!ip) return {}
  return PROXY_SECRET
    ? { 'x-swipe-proxy': PROXY_SECRET, 'x-swipe-client-ip': ip }
    : { 'x-forwarded-for': ip }
}

/**
 * One Swipe API runs on one network. The web app can reach one for each: API_URL serves
 * STELLAR_NETWORK, and API_URL_TESTNET / API_URL_MAINNET name an API for the other.
 */
const API_URLS: Record<NetworkName, string | undefined> = {
  testnet: process.env.API_URL_TESTNET || (defaultNetwork === 'testnet' ? API_URL : undefined),
  mainnet: process.env.API_URL_MAINNET || (defaultNetwork === 'mainnet' ? API_URL : undefined),
}

export const apiUrlFor = (n: NetworkName) => API_URLS[n]

export const asNetwork = (v: unknown): NetworkName | undefined =>
  v === 'testnet' || v === 'mainnet' ? v : undefined

/** The network this browser chose in Settings, if this server can reach an API for it. */
export async function chosenNetwork(): Promise<NetworkName> {
  const n = asNetwork((await cookies()).get(NETWORK_COOKIE)?.value)
  return n && API_URLS[n] ? n : defaultNetwork
}

/** The network a request is for: a page names it (x-swipe-network), else the browser's choice. */
export async function requestNetwork(req: Request): Promise<NetworkName> {
  const n = asNetwork(req.headers.get('x-swipe-network'))
  return n && API_URLS[n] ? n : chosenNetwork()
}

/**
 * Whether a request came from this site's own pages. Another site can make a visitor's browser
 * send a plain form here, but not JSON, and browsers say where a request came from.
 */
export function fromOwnPage(req: Request): boolean {
  const from = req.headers.get('sec-fetch-site')
  return (
    (from === null || from === 'same-origin') &&
    /^application\/json\b/i.test(req.headers.get('content-type') ?? '')
  )
}

export const notFromHere = () =>
  Response.json(
    { error: { code: 'wrong_site', message: 'Open Swipe itself to do this.' } },
    { status: 403 },
  )

/**
 * The cookie holding the business's secret API key, one per network (a testnet business and
 * a mainnet business are different accounts). httpOnly: page scripts never see it.
 */
export const sessionCookieName = (n: NetworkName) =>
  n === 'testnet' ? 'swipe_key' : 'swipe_key_mainnet'

export const sessionCookie = (n: NetworkName, value: string, secure: boolean) => ({
  name: sessionCookieName(n),
  value,
  httpOnly: true,
  sameSite: 'lax' as const,
  secure,
  path: '/',
  maxAge: 60 * 60 * 24 * 30,
})
