import { rpc } from '@stellar/stellar-sdk'
import { network } from './network.js'

/*
 * Swipe's connection to a Stellar RPC. Public RPCs are shared: under load they answer "preflight
 * queue full" (-32004), 429 or 5xx, and now and then an empty body. Asking again a moment later
 * works, so every read does. Sending a transaction is never repeated here: the first attempt may
 * have landed, and the caller follows its hash instead.
 */

const ATTEMPTS = 6

type Post = (url: string, data?: unknown, config?: unknown) => Promise<{ data: unknown }>

/** Whether a JSON-RPC answer is one to ask for again: empty, or the server saying it's busy. */
function busyAnswer(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return true
  const error = (data as { error?: { code?: number; message?: string } }).error
  return error?.code === -32004 || /queue full|rate limit/i.test(error?.message ?? '')
}

/** Whether a failed request is worth repeating: no answer at all, 429, or a server error. */
function busyFailure(err: unknown): boolean {
  const status = (err as { response?: { status?: number } }).response?.status
  return status === undefined || status === 429 || status >= 500
}

/** `post`, with reads repeated while the RPC is busy: after 0.5s, 1s, 2s, 4s and 8s. */
export function retryReads(
  post: Post,
  wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
): Post {
  return async (url, data, config) => {
    const isSend = (data as { method?: string } | undefined)?.method === 'sendTransaction'
    for (let attempt = 1; ; attempt++) {
      const last = isSend || attempt === ATTEMPTS
      try {
        const res = await post(url, data, config)
        if (last || !busyAnswer(res.data)) {
          if (typeof res.data !== 'object' || res.data === null)
            throw new Error('The Stellar RPC sent an empty answer.')
          return res
        }
      } catch (err) {
        if (last || !busyFailure(err)) throw err
      }
      await wait(250 * 2 ** attempt)
    }
  }
}

export const server = () => {
  const s = new rpc.Server(network.rpcUrl)
  s.httpClient.post = retryReads(
    s.httpClient.post.bind(s.httpClient) as Post,
  ) as typeof s.httpClient.post
  return s
}
