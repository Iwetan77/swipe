/** A refusal from Swipe, with the API's plain-words message. */
export class SwipeApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Call the Swipe API through the web app's proxy (which adds the session key). */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}) {
  const { json, ...rest } = init
  const res = await fetch(`/api/swipe${path}`, {
    ...rest,
    headers: {
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(rest.headers as Record<string, string> | undefined),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    cache: 'no-store',
  })
  const body = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string }
  }
  if (!res.ok)
    throw new SwipeApiError(
      res.status,
      body.error?.code ?? 'error',
      body.error?.message ?? 'Something went wrong. Try again.',
    )
  return body as T
}

export interface Intent {
  id: string
  status: 'requires_payment' | 'paid' | 'expired' | 'canceled'
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  description: string | null
  invoice_id: string
  pay_to: string
  checkout_url: string
  created_at: string
  expires_at: string
  paid_at: string | null
  paid_tx: string | null
  paid_via: string | null
  payer: string | null
}

export interface CheckoutView {
  id: string
  status: Intent['status']
  amount: string
  amount_units: string
  asset: Intent['asset']
  description: string | null
  pay_to: string
  expires_at: string
  paid_at: string | null
  paid_tx: string | null
  invoice_id: string
  business: { name: string; account: string }
}

export interface Business {
  id: string
  name: string
  account: string
  activated: boolean
  invoicing_key: string
}

/** The business's day at a glance, in its own time zone. Totals are base units. */
export interface Summary {
  tz: string
  today: { date: string; total_units: string; count: number }
  hourly: { hour: number; total_units: string; count: number }[]
  daily: { date: string; total_units: string; count: number }[]
  open_intents: number
  all_time: { count: number }
  last_paid_at: string | null
}

/** One payment the chain carried for an intent, and what Swipe did with it. */
export interface ChainPayment {
  event_id: string
  kind: 'registry' | 'transfer'
  tx_hash: string
  ledger: number
  from: string
  amount_units: string
  outcome:
    | 'settled'
    | 'duplicate'
    | 'wrong_amount'
    | 'wrong_token'
    | 'expired'
    | 'canceled'
    | string
}
