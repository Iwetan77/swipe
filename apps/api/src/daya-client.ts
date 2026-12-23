import { isMainnet } from '@swipe/chain'
import { config } from './config.js'
import { OffRampError } from './offramp/provider.js'

/** How to reach Daya: its address and the business key. */
export interface DayaAccess {
  /** https://api.sandbox.daya.co or https://api.daya.co */
  url: string
  apiKey: string
}

/**
 * Whether these Daya settings may be used on this network. Real naira must never buy test
 * dollars, and pretend naira must never buy real ones: a live key works only on mainnet, a test
 * key only on testnet.
 */
export const dayaFits = (d: DayaAccess, mainnet = isMainnet) =>
  Boolean(d.url && d.apiKey) && d.apiKey.startsWith(mainnet ? 'daya_sk_live_' : 'daya_sk_test_')

/** Say once, at start, that a key is set but belongs to the other network. */
export function warnIfDayaMismatch() {
  if (config.daya.apiKey && !dayaFits(config.daya))
    console.warn(
      `daya: DAYA_API_KEY is not a ${isMainnet ? 'live' : 'test'} key, so it is not used on ${isMainnet ? 'mainnet' : 'testnet'}`,
    )
}

/** One call to Daya. A refusal comes back as an OffRampError in Daya's own words. */
export function dayaClient(cfg: DayaAccess, fetcher: typeof fetch = fetch) {
  return async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    let res: Response
    try {
      res = await fetcher(`${cfg.url.replace(/\/$/, '')}${path}`, {
        method,
        headers: {
          'X-Api-Key': cfg.apiKey,
          'content-type': 'application/json',
          ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new OffRampError(502, 'Bank transfers are not answering right now. Try again shortly.')
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) {
      const message = (json.error as { message?: string } | undefined)?.message
      throw new OffRampError(
        res.status === 404 ? 404 : res.status < 500 ? 422 : 502,
        message ?? `Daya answered ${res.status}.`,
      )
    }
    // Lists come wrapped in `data`; single objects carry their own id.
    const wrapped = json.data !== undefined && json.id === undefined && json.object === undefined
    return (wrapped ? json.data : json) as T
  }
}
