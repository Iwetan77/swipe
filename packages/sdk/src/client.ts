/**
 * The Swipe API client. The CLI and the dashboard use this same client.
 *
 *   const swipe = new Swipe({ apiKey: process.env.SWIPE_API_KEY })
 *   const intent = await swipe.paymentIntents.create({ amount: '12.50' }, { idempotencyKey: orderId })
 *   // send the customer to intent.checkout_url, or show intent.pay_to as a QR code
 */

import { mppSecret } from './mpp.js'
import { protectRoute, type RoutePrice } from './protect.js'

export interface PaymentIntent {
  id: string
  object: 'payment_intent'
  status: 'requires_payment' | 'paid' | 'expired' | 'canceled'
  /** Exact decimal, e.g. "12.5". */
  amount: string
  /** Integer base units as a string (USDC has 7 decimals). */
  amount_units: string
  asset: 'USDC' | 'EURC'
  token: string
  description: string | null
  items: { product_id: string; name: string; quantity: number; unit_price_units: string }[] | null
  invoice_id: string
  /** Muxed address any wallet can pay; the invoice id is inside it. */
  pay_to: string
  checkout_url: string
  created_at: string
  expires_at: string
  paid_at: string | null
  paid_tx: string | null
  paid_via: 'registry' | 'transfer' | null
  payer: string | null
}

export interface Product {
  id: string
  object: 'product'
  name: string
  price: string
  price_units: string
  asset: 'USDC' | 'EURC'
}

export interface Business {
  id: string
  object: 'business'
  name: string
  account: string
  activated: boolean
  invoicing_rule_id: number | null
  invoicing_key: string
  webhook_url: string | null
}

export interface Registration {
  id: string
  name: string
  account: string
  api_key: string
  webhook_secret: string
  invoicing_key: {
    public_key: string
    rule: {
      context: { type: 'call_contract'; contract: string }
      signer: { type: 'ed25519'; verifier: string; public_key: string }
      name: string
    }
  }
  activated: boolean
}

export interface ChainPaymentRecord {
  event_id: string
  kind: 'registry' | 'transfer'
  tx_hash: string
  ledger: number
  from: string
  amount_units: string
  outcome: string
}

export interface CheckoutView {
  id: string
  status: PaymentIntent['status']
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  token: string
  description: string | null
  items: PaymentIntent['items']
  pay_to: string
  expires_at: string
  paid_at: string | null
  paid_tx: string | null
  business: { name: string; account: string }
  registry: string
  invoice_id: string
}

export class SwipeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'SwipeError'
  }
}

export const DEFAULT_BASE_URL = 'http://localhost:8787'

type Fetch = typeof fetch

async function request<T>(
  fetchImpl: Fetch,
  baseUrl: string,
  method: string,
  path: string,
  opts: { body?: unknown; apiKey?: string; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey
  const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  if (!res.ok) {
    const e = (json?.error ?? {}) as { code?: string; message?: string }
    throw new SwipeError(res.status, e.code ?? 'http_error', e.message ?? `HTTP ${res.status}`)
  }
  return json as T
}

/** Public checkout calls: no API key; anyone with the payment link can use them. */
export class Checkout {
  constructor(
    private readonly baseUrl = DEFAULT_BASE_URL,
    private readonly fetchImpl: Fetch = fetch,
  ) {}
  get(id: string) {
    return request<CheckoutView>(this.fetchImpl, this.baseUrl, 'GET', `/v1/checkout/${id}`)
  }
  /** The call to sign: base64 XDR of the host function and the unsigned authorizations. */
  prepare(id: string, payer: string) {
    return request<{ func: string; auth: string[]; latest_ledger: number }>(
      this.fetchImpl,
      this.baseUrl,
      'POST',
      `/v1/checkout/${id}/prepare`,
      { body: { payer } },
    )
  }
  submit(id: string, signed: { func: string; auth: string[] }) {
    return request<{ hash: string; status: 'submitted' }>(
      this.fetchImpl,
      this.baseUrl,
      'POST',
      `/v1/checkout/${id}/submit`,
      { body: signed },
    )
  }
}

/** An invoice: lines, a due date, and the payment intent that collects it. */
export interface Invoice {
  id: string
  object: 'invoice'
  number: string
  status: 'open' | 'overdue' | 'paid' | 'canceled' | 'expired'
  customer: { name: string; email: string | null }
  lines: { description: string; quantity: number; unit_amount: string; amount: string }[]
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  memo: string | null
  due_date: string
  payable_until: string
  paid_at: string | null
  paid_tx: string | null
  payer: string | null
  payment_intent: string
  checkout_url: string
}

/** A batch payout. The owner signs `prepare`'s call with their passkey; then report `sent`. */
export interface Payout {
  id: string
  object: 'payout'
  batch: number
  name: string | null
  asset: 'USDC' | 'EURC'
  status: 'draft' | 'sent' | 'settled'
  amount: string
  line_count: number
  paid_count: number
  paid_amount: string
  failed_count: number
  lines: {
    index: number
    to: string
    label: string | null
    amount: string
    result: 'paid' | 'failed' | null
  }[]
  tx: string | null
}

/** A cash-out to a Nigerian bank. `live: false` means the sandbox provider: no money moved. */
export interface CashOut {
  id: string
  object: 'cash_out'
  provider: 'daya' | 'sandbox'
  live: boolean
  state: 'awaiting_deposit' | 'processing' | 'paid' | 'failed'
  usdc: string
  ngn: string
  rate: string
  bank: { code: string; name: string }
  account_name: string
  deposit: { address: string; chain: string }
}

export class Swipe {
  readonly baseUrl: string
  private readonly apiKey: string
  private readonly fetchImpl: Fetch
  /** The public checkout calls, on the same API. */
  readonly checkout: Checkout

  constructor(opts: { apiKey: string; baseUrl?: string; fetch?: Fetch }) {
    this.apiKey = opts.apiKey
    this.baseUrl = opts.baseUrl ?? DEFAULT_BASE_URL
    this.fetchImpl = opts.fetch ?? fetch
    this.checkout = new Checkout(this.baseUrl, this.fetchImpl)
  }

  /** Register a business for a smart account. Returns the API key once; keep it secret. */
  static register(
    body: { name: string; account: string; webhook_url?: string },
    opts: { baseUrl?: string; fetch?: Fetch } = {},
  ) {
    return request<Registration>(
      opts.fetch ?? fetch,
      opts.baseUrl ?? DEFAULT_BASE_URL,
      'POST',
      '/v1/businesses',
      {
        body,
      },
    )
  }

  private call<T>(
    method: string,
    path: string,
    opts: { body?: unknown; idempotencyKey?: string } = {},
  ) {
    return request<T>(this.fetchImpl, this.baseUrl, method, path, { ...opts, apiKey: this.apiKey })
  }

  readonly business = {
    retrieve: () => this.call<Business>('GET', '/v1/business'),
    update: (body: { name?: string; webhook_url?: string | null }) =>
      this.call<Business>('PATCH', '/v1/business', { body }),
    /** After adding the invoicing key's rule on-chain, tell Swipe its id. */
    activate: (ruleId: number) =>
      this.call<Business>('POST', '/v1/business/activate', { body: { rule_id: ruleId } }),
  }

  readonly products = {
    create: (body: { name: string; price: string; asset?: 'USDC' | 'EURC' }) =>
      this.call<Product>('POST', '/v1/products', { body }),
    list: () => this.call<{ data: Product[] }>('GET', '/v1/products'),
  }

  /**
   * Charge for a route with x402 or MPP (Hono middleware). Agents pay per request in USDC or
   * EURC with either protocol; the money lands in this business's account.
   *
   *   app.use('/report', swipe.protect('GET /report', '$0.05'))
   */
  protect(route: string, price: RoutePrice, extra: { description?: string } = {}) {
    let account: Promise<string> | null = null
    return protectRoute(
      {
        baseUrl: this.baseUrl,
        fetch: this.fetchImpl,
        mppSecret: mppSecret(this.apiKey),
        account: () => {
          account ??= this.business.retrieve().then((b) => b.account)
          return account
        },
      },
      route,
      price,
      extra,
    )
  }

  readonly paymentIntents = {
    /** Either `items` (priced by the server) or `amount`. An idempotency key is required. */
    create: (
      body:
        | { items: { product_id: string; quantity: number }[]; description?: string }
        | { amount: string; asset?: 'USDC' | 'EURC'; description?: string },
      opts: { idempotencyKey: string },
    ) =>
      this.call<PaymentIntent>('POST', '/v1/payment_intents', {
        body,
        idempotencyKey: opts.idempotencyKey,
      }),
    retrieve: (id: string) => this.call<PaymentIntent>('GET', `/v1/payment_intents/${id}`),
    list: (q: { status?: PaymentIntent['status']; limit?: number } = {}) => {
      const qs = new URLSearchParams(
        Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]),
      ).toString()
      return this.call<{ data: PaymentIntent[] }>('GET', `/v1/payment_intents${qs ? `?${qs}` : ''}`)
    },
    /** Every on-chain payment Swipe saw for this intent, and what it did with each. */
    payments: (id: string) =>
      this.call<{ data: ChainPaymentRecord[] }>('GET', `/v1/payment_intents/${id}/payments`),
    /** Wait until an intent is paid (or the timeout passes). */
    waitForPaid: async (id: string, { timeoutMs = 60_000, everyMs = 1000 } = {}) => {
      const until = Date.now() + timeoutMs
      for (;;) {
        const intent = await this.call<PaymentIntent>('GET', `/v1/payment_intents/${id}`)
        if (intent.status === 'paid' || Date.now() > until) return intent
        await new Promise((r) => setTimeout(r, everyMs))
      }
    },
  }

  readonly invoices = {
    create: (
      body: {
        customer: { name: string; email?: string }
        lines: { description: string; quantity: number; unit_amount: string }[]
        due_date: string
        asset?: 'USDC' | 'EURC'
        memo?: string
      },
      opts: { idempotencyKey: string },
    ) => this.call<Invoice>('POST', '/v1/invoices', { body, idempotencyKey: opts.idempotencyKey }),
    retrieve: (id: string) => this.call<Invoice>('GET', `/v1/invoices/${id}`),
    list: (q: { status?: Invoice['status'] } = {}) =>
      this.call<{ data: Invoice[] }>('GET', `/v1/invoices${q.status ? `?status=${q.status}` : ''}`),
    cancel: (id: string) => this.call<Invoice>('POST', `/v1/invoices/${id}/cancel`),
  }

  readonly payouts = {
    /** From a CSV (`address,amount,note` rows) or a list of lines. Nothing moves yet. */
    create: (
      body: { name?: string; asset?: 'USDC' | 'EURC' } & (
        | { csv: string }
        | { lines: { to: string; amount: string; label?: string }[] }
      ),
      opts: { idempotencyKey?: string } = {},
    ) => this.call<Payout>('POST', '/v1/payouts', { body, ...opts }),
    retrieve: (id: string) => this.call<Payout>('GET', `/v1/payouts/${id}`),
    list: () => this.call<{ data: Payout[] }>('GET', '/v1/payouts'),
    /** The one call that pays every line, for the owner's passkey to sign. */
    prepare: (id: string) =>
      this.call<{ func: string; auth: string[]; latest_ledger: number }>(
        'POST',
        `/v1/payouts/${id}/prepare`,
      ),
    /** After submitting: Swipe reads each line's result from the chain. */
    sent: (id: string, tx: string) =>
      this.call<Payout>('POST', `/v1/payouts/${id}/sent`, { body: { tx } }),
  }

  readonly cashOuts = {
    quote: (amount: string) =>
      this.call<{ usdc: string; ngn: string; rate: string; fee_ngn: string; live: boolean }>(
        'POST',
        '/v1/cash_outs/quote',
        { body: { amount } },
      ),
    resolve: (bankCode: string, accountNumber: string) =>
      this.call<{ bank: { code: string; name: string }; account_name: string }>(
        'POST',
        '/v1/cash_outs/resolve',
        { body: { bank_code: bankCode, account_number: accountNumber } },
      ),
    create: (
      body: { amount: string; bank_code: string; account_number: string },
      opts: { idempotencyKey: string },
    ) => this.call<CashOut>('POST', '/v1/cash_outs', { body, idempotencyKey: opts.idempotencyKey }),
    retrieve: (id: string) => this.call<CashOut>('GET', `/v1/cash_outs/${id}`),
  }
}
