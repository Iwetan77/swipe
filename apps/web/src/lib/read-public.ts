import 'server-only'
import { defaultNetwork } from '@swipe/chain/browser'
import { apiUrlFor, asNetwork } from './server'

/**
 * Something anyone with its link may see, read on the server so the page and its preview arrive
 * complete. Null when there is no such thing, or Swipe can't be reached just now: the page asks
 * again from the browser.
 */
export async function readPublic<T>(path: string, network: string | undefined): Promise<T | null> {
  const api = apiUrlFor(asNetwork(network) ?? 'testnet') ?? apiUrlFor(defaultNetwork)
  try {
    const res = await fetch(`${api}${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}
