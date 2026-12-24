import { rpc } from '@stellar/stellar-sdk'
import { network } from './network.js'

/*
 * Swipe's connection to a Stellar RPC. Public RPCs are shared: under load they answer "preflight
 * queue full" (-32004), 429 or 5xx, and now and then an empty body, or never answer at all. Asking
 * again a moment later works, so every read does. Sending a transaction is never repeated here:
 * the first attempt may have landed, and the caller follows its hash instead.
 */

const ATTEMPTS = 6
/** How long to wait for an answer before asking again: 6s, then longer each time, up to 30s. */
const patienceFor = (attempt: number) => Math.min(6_000 * attempt, 30_000)

/** Whether a JSON-RPC answer is one to ask for again: empty, or the server saying it's busy. */
function busyAnswer(text: string): boolean {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return true
  }
  if (typeof body !== 'object' || body === null) return true
  const error = (body as { error?: { code?: number; message?: string } }).error
  return error?.code === -32004 || /queue full|rate limit/i.test(error?.message ?? '')
}

/** `fetch`, with reads repeated while the RPC is busy or silent: after 0.5s, 1s, 2s, 4s and 8s. */
export function retryReads(
  fetcher: typeof fetch,
  wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  patience = patienceFor,
): typeof fetch {
  return async (input, init) => {
    if (String(init?.body ?? '').includes('"sendTransaction"')) return fetcher(input, init)
    const asker = init?.signal
    for (let attempt = 1; ; attempt++) {
      const last = attempt === ATTEMPTS
      // Ends this attempt when no answer comes, or when whoever asked gives up.
      const attemptEnd = new AbortController()
      const giveUp = () => attemptEnd.abort(asker?.reason)
      if (asker?.aborted) giveUp()
      asker?.addEventListener('abort', giveUp)
      const timer = setTimeout(
        () => attemptEnd.abort(new Error('The Stellar network did not answer in time.')),
        patience(attempt),
      )
      try {
        const res = await fetcher(input, { ...init, signal: attemptEnd.signal })
        // Read here, so an answer that stops halfway is asked for again too.
        const text = await res.text()
        const again = res.ok ? busyAnswer(text) : res.status === 429 || res.status >= 500
        if (last || !again)
          return new Response(text || null, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
      } catch (err) {
        // Whoever asked has given up (a timeout, a closed page): so does this.
        if (last || asker?.aborted) throw err
      } finally {
        clearTimeout(timer)
        asker?.removeEventListener('abort', giveUp)
      }
      await wait(250 * 2 ** attempt)
    }
  }
}

const STEADY = Symbol.for('swipe.steady-rpc')

/**
 * Make every read from Swipe's RPC patient, whoever makes it. The passkey library and the Stellar
 * SDK open their own connections and take no hook for this, but all of them call `fetch`, so it
 * is wrapped here, for the RPC's address alone. Every other request passes straight through.
 */
export function steadyRpc() {
  const g = globalThis as typeof globalThis & { [STEADY]?: boolean }
  if (g[STEADY]) return
  g[STEADY] = true
  const plain = g.fetch
  const patient = retryReads((input, init) => plain(input, init))
  const home = new URL(network.rpcUrl).href
  g.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const ours =
      init?.method?.toUpperCase() === 'POST' && URL.canParse(url) && new URL(url).href === home
    return ours ? patient(input, init) : plain(input, init)
  }
}

export const server = () => {
  steadyRpc()
  return new rpc.Server(network.rpcUrl)
}
