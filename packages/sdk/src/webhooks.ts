/**
 * Signed webhooks. Swipe sends each event as a JSON body with a `Swipe-Signature` header:
 *
 *   Swipe-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>
 *
 * Verify with the raw body (before JSON parsing), your endpoint's secret and a tolerance, so a
 * captured request can't be replayed later. Works in Node, Bun, Deno, workers and browsers
 * (Web Crypto only).
 */

export const SIGNATURE_HEADER = 'Swipe-Signature'

/** How old a signature may be before it's refused, by default. */
export const DEFAULT_TOLERANCE_SECONDS = 300

export interface WebhookEvent<T = unknown> {
  id: string
  type: 'payment_intent.paid' | 'refund.sent' | (string & {})
  created: number
  data: T
}

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebhookSignatureError'
  }
}

const enc = new TextEncoder()

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)))
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Constant-time string comparison, so timing doesn't leak how much of a signature matched. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Build the header value for a body. Swipe's API uses this; tests can too. */
export async function signWebhook(
  body: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): Promise<string> {
  return `t=${timestamp},v1=${await hmacHex(secret, `${timestamp}.${body}`)}`
}

/**
 * Check a webhook and return its parsed event. Throws WebhookSignatureError if the signature
 * is missing, malformed, wrong, or older than `toleranceSeconds`.
 */
export async function verifyWebhook<T = unknown>(
  body: string,
  header: string | null | undefined,
  secret: string,
  { toleranceSeconds = DEFAULT_TOLERANCE_SECONDS, now = Date.now() } = {},
): Promise<WebhookEvent<T>> {
  if (!header) throw new WebhookSignatureError(`missing ${SIGNATURE_HEADER} header`)
  const parts = new Map<string, string[]>()
  for (const piece of header.split(',')) {
    const [k, v] = piece.split('=', 2)
    if (!k || !v) continue
    parts.set(k.trim(), [...(parts.get(k.trim()) ?? []), v.trim()])
  }
  const t = Number(parts.get('t')?.[0])
  const signatures = parts.get('v1') ?? []
  if (!Number.isInteger(t) || signatures.length === 0)
    throw new WebhookSignatureError('malformed signature header')
  if (Math.abs(Math.floor(now / 1000) - t) > toleranceSeconds)
    throw new WebhookSignatureError('signature is too old (possible replay)')
  const expected = await hmacHex(secret, `${t}.${body}`)
  // More than one v1 is allowed, so a secret can be rotated without dropping events.
  if (!signatures.some((s) => safeEqual(s, expected)))
    throw new WebhookSignatureError('signature does not match')
  return JSON.parse(body) as WebhookEvent<T>
}
