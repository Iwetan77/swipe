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
  /** How much of it has gone back to the customer. */
  amount_refunded: string
  success_url: string | null
  cancel_url: string | null
  /** Your own labels, as you sent them. */
  metadata: Record<string, string>
  appearance: Appearance | null
  /** On one payment (not in lists): the payment link it came through. */
  link?: { id: string; title: string; payer_name: string | null } | null
  /** On one payment (not in lists): the naira the customer sent, when they paid that way. */
  naira?: { status: string; live: boolean; ngn: string; rate: string } | null
  /** On one payment (not in lists): the coin the customer sent, when they paid with crypto. */
  crypto?: { status: string; live: boolean; sent: string; symbol: string; chain: string } | null
}

/** Money going back to a customer. Your app asks for it; the business's owner sends it. */
export interface Refund {
  id: string
  object: 'refund'
  payment_intent: string
  /** The extra payment it returns (its event_id); null when it returns the charge's own. */
  payment: string | null
  status: 'requested' | 'sending' | 'refunded' | 'canceled'
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  reason: string | null
  to: string | null
  /** Why the last try didn't go through. */
  problem: string | null
  tx: string | null
  /** Where the owner approves it. */
  dashboard_url: string
  created_at: string
  refunded_at: string | null
}

/** How checkout looks, so it matches the app your customer came from. */
export interface Appearance {
  /** The top of the page and its buttons, as `#rrggbb`. Words on it stay readable by themselves. */
  color?: string
  /** Left out, it follows what the customer uses on Swipe. */
  theme?: 'light' | 'dark'
  /** Corners of buttons and boxes in pixels, 0 (square) to 24. */
  radius?: number
}

/** One address that takes payments from any number of people. */
export interface PaymentLink {
  id: string
  object: 'payment_link'
  title: string
  note: string | null
  /** Null when the customer types it. */
  amount: string | null
  asset: 'USDC' | 'EURC'
  ask_name: boolean
  active: boolean
  url: string
  paid_count: number
  paid_amount: string
  created_at: string
}

/** A payment link with who paid through it, newest first. */
export type PaymentLinkDetail = PaymentLink & {
  payments: { id: string; payer_name: string | null; amount: string; paid_at: string }[]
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
  /** What arrived; null when it's neither USDC nor EURC. */
  asset: 'USDC' | 'EURC' | null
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
  appearance: Appearance | null
  /** True when an app asked for a look or a way back; false opens as Swipe's own ticket. */
  from_app: boolean
  registry: string
  invoice_id: string
  /** Where to go once it's paid; null until then. */
  success_url: string | null
  cancel_url: string | null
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
  /** Where the owner checks the list and signs it. */
  dashboard_url: string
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

/** A staff, agent or card key, with its rules and what the chain says about it right now. */
export interface Key {
  id: string
  object: 'key'
  kind: 'staff' | 'agent' | 'card'
  name: string
  public_key: string
  asset: 'USDC' | 'EURC'
  /** `pending` until the owner's passkey has added it to the account. */
  status: 'pending' | 'active' | 'removed'
  rule_id: number | null
  rules: KeyRules & { period: 'day' | 'week' | 'month' }
  expires_at: string | null
  /** Read from the spend policy; null until the key is on the account. */
  chain: (KeyRules & { frozen: boolean; spent: string; left: string }) | null
}

export interface KeyRules {
  limit: string
  max_payment: string | null
  approval_over: string | null
  /** Who the key may pay; empty means anyone. */
  payees: string[]
}

/** A new key: its secret (shown once) and the rule the owner's passkey must add. */
export type CreatedKey = Key & {
  secret: string
  install: {
    account: string
    token: string
    spend_policy: string
    valid_until_ledger: number | null
    rules: {
      limit_units: string
      period_ledgers: number
      max_payment_units: string
      approval_over_units: string
      payees: string[]
    }
  }
}

/** A key asking its owner to allow one payment. */
export interface ApprovalRequest {
  id: string
  object: 'approval_request'
  status: 'pending' | 'approved' | 'declined'
  key: { id: string; name: string; kind: Key['kind']; public_key: string }
  to: string
  amount: string
  asset: 'USDC' | 'EURC'
  note: string | null
  created_at: string
  approve_tx: string | null
}

/** What the business took, today and over the last 14 days. */
export interface Summary {
  object: 'summary'
  tz: string
  today: { date: string; total_units: string; count: number }
  daily: { date: string; total_units: string; count: number }[]
  open_intents: number
  last_paid_at: string | null
}

/** A call Swipe built for the owner: sign `auth` with the passkey, then `swipe.relay` it. */
export interface OwnerCall {
  func: string
  auth: string[]
  latest_ledger: number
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

  /** Today's takings and the last 14 days, in a time zone ("Africa/Lagos"; UTC by default). */
  summary(tz = 'UTC') {
    return this.call<Summary>('GET', `/v1/summary?tz=${encodeURIComponent(tz)}`)
  }

  /** Submit a call the owner's passkey signed. Swipe pays the network fee. */
  relay(signed: { func: string; auth: string[] }) {
    return this.call<{ hash: string; ledger: number | null; kind: string }>('POST', '/v1/relay', {
      body: signed,
    })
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
      body: (
        | { items: { product_id: string; quantity: number }[] }
        | { amount: string; asset?: 'USDC' | 'EURC' }
      ) & {
        description?: string
        /** Where checkout sends the customer once paid; `payment_intent=pi_...` is added. */
        success_url?: string
        /** Where "Go back" on checkout leads. */
        cancel_url?: string
        /** Your own labels, like an order number. They come back here and in webhooks. */
        metadata?: Record<string, string>
        /** Make this checkout match your app. */
        appearance?: Appearance
      },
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
    /** Close an open charge, on-chain first, so its link can't be paid afterwards. */
    cancel: (id: string) => this.call<PaymentIntent>('POST', `/v1/payment_intents/${id}/cancel`),
    /** Every on-chain payment Swipe saw for this intent, and what it did with each. */
    payments: (id: string) =>
      this.call<{ data: ChainPaymentRecord[] }>('GET', `/v1/payment_intents/${id}/payments`),
    /** Wait until an intent is paid or closed (or the timeout passes). */
    waitForPaid: async (id: string, { timeoutMs = 60_000, everyMs = 1000 } = {}) => {
      const until = Date.now() + timeoutMs
      for (;;) {
        const intent = await this.call<PaymentIntent>('GET', `/v1/payment_intents/${id}`)
        if (intent.status !== 'requires_payment' || Date.now() > until) return intent
        await new Promise((r) => setTimeout(r, everyMs))
      }
    },
  }

  /**
   * Refunds. Asking moves nothing: the money is in the business's own account, so its owner sends
   * it back with a swipe on their dashboard. Then your webhook hears `refund.sent`.
   */
  readonly refunds = {
    create: (
      body: {
        payment_intent: string
        /** Leave it out for all that's left. */
        amount?: string
        /** An extra payment to return instead: its `event_id` from `paymentIntents.payments`. */
        payment?: string
        /** Shown to the owner, and kept with the payment. */
        reason?: string
      },
      opts: { idempotencyKey: string },
    ) => this.call<Refund>('POST', '/v1/refunds', { body, idempotencyKey: opts.idempotencyKey }),
    retrieve: (id: string) => this.call<Refund>('GET', `/v1/refunds/${id}`),
    list: (q: { payment_intent?: string; status?: Refund['status'] } = {}) => {
      const qs = new URLSearchParams(q as Record<string, string>).toString()
      return this.call<{ data: Refund[] }>('GET', `/v1/refunds${qs ? `?${qs}` : ''}`)
    },
    /** Withdraw a request the owner hasn't sent yet. */
    cancel: (id: string) => this.call<Refund>('POST', `/v1/refunds/${id}/cancel`),
  }

  /** Links that take payments from any number of people, with no code on your side. */
  readonly links = {
    create: (
      body: {
        title: string
        /** Leave it out and the customer types how much. */
        amount?: string
        asset?: 'USDC' | 'EURC'
        note?: string
        ask_name?: boolean
      },
      opts: { idempotencyKey: string },
    ) => this.call<PaymentLink>('POST', '/v1/links', { body, idempotencyKey: opts.idempotencyKey }),
    retrieve: (id: string) => this.call<PaymentLinkDetail>('GET', `/v1/links/${id}`),
    list: () => this.call<{ data: PaymentLink[] }>('GET', '/v1/links'),
    /** Turn a link off, or on again. */
    update: (id: string, body: { active: boolean }) =>
      this.call<PaymentLink>('PATCH', `/v1/links/${id}`, { body }),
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

  /**
   * Staff, agent and card keys. Swipe can prepare every change but make none: the owner's
   * passkey signs the calls these return, and the chain enforces the rules.
   */
  readonly keys = {
    create: (body: {
      name: string
      kind: Key['kind']
      limit: string
      period?: 'day' | 'week' | 'month'
      max_payment?: string
      approval_over?: string
      payees?: string[]
      asset?: 'USDC' | 'EURC'
      /** Unix ms the key stops working. */
      expires_at?: number
    }) => this.call<CreatedKey>('POST', '/v1/keys', { body }),
    /** The owner added the key as rule `ruleId`: Swipe checks the chain, then calls it active. */
    activate: (id: string, ruleId: number) =>
      this.call<Key>('POST', `/v1/keys/${id}/activate`, { body: { rule_id: ruleId } }),
    retrieve: (id: string) => this.call<Key>('GET', `/v1/keys/${id}`),
    list: () => this.call<{ all_frozen: boolean; data: Key[] }>('GET', '/v1/keys'),
    prepareFreeze: (id: string) => this.keyAction(id, { action: 'freeze' }),
    prepareUnfreeze: (id: string) => this.keyAction(id, { action: 'unfreeze' }),
    prepareRules: (
      id: string,
      rules: { limit: string; max_payment?: string; approval_over?: string; payees: string[] },
    ) => this.keyAction(id, { action: 'set_rules', ...rules }),
    prepareFreezeAll: (frozen: boolean) =>
      this.call<OwnerCall>('POST', '/v1/keys/freeze_all', { body: { frozen } }),
    /** After changing rules on-chain (or removing the key), refresh Swipe's record. */
    sync: (id: string) => this.call<Key>('POST', `/v1/keys/${id}/sync`),
  }

  private keyAction(id: string, body: Record<string, unknown>) {
    return this.call<OwnerCall>('POST', `/v1/keys/${id}/actions`, { body })
  }

  /** Payments above a key's threshold, waiting for the owner. */
  readonly approvals = {
    list: (q: { status?: ApprovalRequest['status'] } = {}) =>
      this.call<{ data: ApprovalRequest[] }>(
        'GET',
        `/v1/approval_requests${q.status ? `?status=${q.status}` : ''}`,
      ),
    prepare: (id: string) => this.call<OwnerCall>('POST', `/v1/approval_requests/${id}/prepare`),
    /** After relaying the approval: Swipe checks it is on the chain. */
    confirm: (id: string, hash: string) =>
      this.call<ApprovalRequest>('POST', `/v1/approval_requests/${id}/confirm`, { body: { hash } }),
    decline: (id: string) =>
      this.call<ApprovalRequest>('POST', `/v1/approval_requests/${id}/decline`),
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
    prepare: (id: string) => this.call<OwnerCall>('POST', `/v1/payouts/${id}/prepare`),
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
    list: () => this.call<{ data: CashOut[] }>('GET', '/v1/cash_outs'),
  }
}
