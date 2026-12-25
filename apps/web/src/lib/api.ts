import { network } from '@swipe/chain/browser'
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
      // The network this page is on (a payment link names its own), so the proxy picks its API.
      'x-swipe-network': network.name,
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
  /** How much of it went back to the customer. Missing from an API that has no refunds. */
  amount_refunded?: string
  /** Labels the business's own app attached, like its order number. */
  metadata: Record<string, string>
  /** Set when it came through a payment link. Only on one payment, not in lists. */
  link?: { id: string; title: string; payer_name: string | null } | null
  /** Set when the customer paid (or is paying) in naira. Only on one payment, not in lists. */
  naira?: { status: NairaPayment['status']; live: boolean; ngn: string; rate: string } | null
  /** Set when the customer paid (or is paying) with a coin. Only on one payment, not in lists. */
  crypto?: {
    status: CryptoPayment['status']
    live: boolean
    sent: string
    symbol: string
    chain: string
  } | null
}

/** An app's own look for the checkouts it opens. */
export interface Appearance {
  color?: string
  theme?: 'light' | 'dark'
  radius?: number
}

/** A charge being paid in naira: a one-time bank account for one exact amount. */
export interface NairaPayment {
  id: string
  status:
    | 'waiting'
    | 'received'
    | 'review'
    | 'settling'
    | 'settled'
    | 'returning'
    | 'failed'
    | 'expired'
  live: boolean
  ngn: string
  rate: string
  fee_ngn: string
  bank: { name: string; account_number: string; account_name: string }
  problem: string | null
  settle_tx: string | null
  expires_at: string
}

/** A charge being paid with a coin: a one-time address for one exact amount. */
export interface CryptoPayment {
  id: string
  status: 'waiting' | 'arriving' | 'settling' | 'settled' | 'returning' | 'refunded' | 'expired'
  live: boolean
  coin: { id: string; symbol: string; chain: string; network: string; logo: string | null }
  send: string
  address: string
  memo: string | null
  seconds: number
  problem: string | null
  settle_tx: string | null
  expires_at: string
}

/** Who an address belongs to. */
export interface Recipient {
  account: string
  kind: 'swipe' | 'stellar'
  name: string | null
}

export interface Coin {
  id: string
  symbol: string
  chain: string
  network: string
  logo: string | null
  price: number
}

export interface Coins {
  data: Coin[]
  naira: boolean
  min: string
  max: string
}

/** Money on its way into a Swipe account. */
export interface Topup {
  id: string
  method: 'crypto' | 'naira'
  status: 'waiting' | 'arriving' | 'review' | 'crediting' | 'credited' | 'refunded' | 'expired'
  live: boolean
  amount: string
  coin?: { symbol: string; chain: string; network?: string; logo?: string | null }
  send?: string
  address?: string
  memo?: string | null
  ngn?: string
  bank?: { name: string; account_number: string; account_name: string }
  credit_tx: string | null
  expires_at: string
}

/** What a withdrawal can go to. */
export interface WithdrawOptions {
  available: boolean
  /** The dollars leave, and nothing reaches the bank or the other network yet. */
  preview: boolean
  coins: Coin[]
  banks: { code: string; name: string }[]
  min: string
  max: string
}

/** Money on its way out of a Swipe account, to a bank or another network. */
export interface Withdrawal {
  id: string
  method: 'crypto' | 'bank'
  status: 'waiting' | 'sending' | 'sent' | 'done' | 'failed'
  preview: boolean
  amount: string
  coin?: { symbol: string; chain: string; network: string; logo: string | null }
  address?: string
  gets?: string
  bank?: { name: string; account_number: string; account_name: string }
  ngn?: string
  tx: string | null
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
  /** How much of it went back to the customer. */
  amount_refunded?: string
  invoice_id: string
  business: { name: string; account: string }
  /** How the app it was opened from wants it to look. */
  appearance?: Appearance | null
  /** A business's app opened it, so it isn't dressed as Swipe's own ticket. */
  from_app?: boolean
  /** Back to the app that sent the customer: after paying (set once paid), or giving up. */
  success_url: string | null
  cancel_url: string | null
  /** Whether this one can be paid in naira. */
  naira: boolean
  /** Whether this one can be paid with any coin. */
  crypto?: boolean
  /** Set when this payment is an invoice. */
  invoice: PublicInvoice | null
}

export type InvoiceStatus = 'open' | 'overdue' | 'paid' | 'canceled' | 'expired'

export interface InvoiceLine {
  description: string
  quantity: number
  unit_amount: string
  amount: string
  amount_units: string
}

/** What the payer sees of an invoice (no email). */
export interface PublicInvoice {
  number: string
  status: InvoiceStatus
  customer_name: string
  lines: InvoiceLine[]
  memo: string | null
  due_date: string
}

export interface PayLinkSummary {
  id: string
  from_name: string
  note: string | null
  status: 'active' | 'expired' | 'paid' | 'closed'
  created_at: string
  expires_at: string
}

export interface Invoice {
  id: string
  number: string
  status: InvoiceStatus
  customer: { name: string; email: string | null }
  lines: InvoiceLine[]
  amount: string
  amount_units: string
  asset: Intent['asset']
  memo: string | null
  due_date: string
  due_at: string
  created_at: string
  payable_until: string
  paid_at: string | null
  paid_tx: string | null
  payer: string | null
  payment_intent: string
  checkout_url: string
  pay_links?: PayLinkSummary[]
}

/** A someone-else-pays link as its page opens it. */
export interface PayLinkView {
  id: string
  status: PayLinkSummary['status']
  from_name: string
  note: string | null
  business: { name: string }
  amount: string
  asset: Intent['asset']
  expires_at: string
  checkout: string | null
}

export interface CreatedPayLink {
  id: string
  url: string
  from_name: string
  note: string | null
  expires_at: string
}

export interface Business {
  id: string
  name: string
  account: string
  activated: boolean
  invoicing_key: string
  webhook_url: string | null
  /** The colour customers see where they pay, as #rrggbb; null for Swipe's own. */
}

/** One address that takes payments from any number of people. */
export interface PaymentLink {
  id: string
  title: string
  note: string | null
  /** Null when the customer types it. */
  amount: string | null
  asset: Intent['asset']
  ask_name: boolean
  /** How often each customer pays; null, or missing on an older server, for once. */
  every?: Every | null
  active: boolean
  url: string
  paid_count: number
  paid_amount: string
  created_at: string
  /** Only on one link, not in lists. */
  payments?: { id: string; payer_name: string | null; amount: string; paid_at: string }[]
}

/** A payment link as its customer sees it. */
export interface PublicLink {
  title: string
  note: string | null
  amount: string | null
  asset: Intent['asset']
  ask_name: boolean
  every?: Every | null
  active: boolean
  business: { name: string }
}

export type Every = 'day' | 'week' | 'month'

interface AnySubscription {
  id: string
  /** The link it was started on. */
  link: string
  title: string
  status: 'pending' | 'active' | 'past_due' | 'ended'
  ended_by: 'customer' | 'business' | 'unpaid' | null
  amount: string
  asset: Intent['asset']
  every: Every
  paid_count: number
  next_payment_at: string | null
  problem: string | null
  created_at: string
}

/** A customer who pays regularly, as the business sees them. */
export interface Subscription extends AnySubscription {
  customer: { name: string | null; account: string }
}

/** The same, as the customer sees it. */
export interface MySubscription extends AnySubscription {
  business: { name: string }
  slug: string
  rule_id: number | null
  checkout: string | null
}

/** A secret key for one of the business's own apps. */
export interface AppKey {
  id: string
  name: string
  hint: string
  created_at: string
  used_at: string | null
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
/** Money going back to a customer. It moves only when the owner swipes. */
export interface Refund {
  id: string
  payment_intent: string
  /** The extra payment it returns; null when it returns the charge's own. */
  payment: string | null
  status: 'requested' | 'sending' | 'refunded' | 'canceled'
  amount: string
  asset: Intent['asset']
  reason: string | null
  to: string | null
  /** Why the last try didn't go through. */
  problem: string | null
  tx: string | null
  created_at: string
  refunded_at: string | null
  /** Where it can go straight back to; null when the owner has to say. Only on one refund. */
  came_from?: string | null
}

export interface ChainPayment {
  event_id: string
  kind: 'registry' | 'transfer'
  tx_hash: string
  ledger: number
  from: string
  amount_units: string
  /** What arrived; null when it's neither dollars nor euros. */
  asset?: Intent['asset'] | null
  outcome:
    | 'settled'
    | 'duplicate'
    | 'wrong_amount'
    | 'wrong_token'
    | 'expired'
    | 'canceled'
    | string
}

export type KeyKind = 'staff' | 'agent' | 'card'

/** A spend key. `rules` is Swipe's record; `chain` is what the spend policy holds right now. */
export interface SpendKey {
  id: string
  kind: KeyKind
  name: string
  public_key: string
  asset: 'USDC' | 'EURC'
  token: string
  status: 'pending' | 'active' | 'removed'
  rule_id: number | null
  rules: {
    limit: string
    period: 'day' | 'week' | 'month'
    max_payment: string | null
    approval_over: string | null
    payees: string[]
  }
  expires_at: string | null
  valid_until_ledger: number | null
  created_at: string
  chain: {
    frozen: boolean
    spent: string
    spent_units: string
    left: string
    limit: string
    max_payment: string | null
    approval_over: string | null
    payees: string[]
    period_started_ledger: number
    approvals: { to: string; amount: string; until_ledger: number }[]
  } | null
}

/** What creating a key returns: the key, its secret (shown once), and how to install it. */
export interface CreatedKey extends SpendKey {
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

/** A call Swipe prepared for the owner's passkey to sign. */
export interface PreparedCall {
  func: string
  auth: string[]
  latest_ledger: number
}

/** A key holder asking the owner to approve one payment. */
export interface ApprovalRequest {
  id: string
  status: 'pending' | 'approved' | 'declined'
  key: { id: string; name: string; kind: KeyKind; public_key: string }
  to: string
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  note: string | null
  created_at: string
  decided_at: string | null
  approve_tx: string | null
}

/** A batch payout: many people paid in one signed call. */
export interface Payout {
  id: string
  object: 'payout'
  batch: number
  name: string | null
  asset: 'USDC' | 'EURC'
  /** draft: not signed yet. sent: on its way. settled: every line's result is known. */
  status: 'draft' | 'sent' | 'settled'
  amount: string
  amount_units: string
  line_count: number
  paid_count: number
  paid_amount: string
  failed_count: number
  failed_amount: string
  lines: {
    index: number
    to: string
    label: string | null
    amount: string
    amount_units: string
    result: 'paid' | 'failed' | null
  }[]
  tx: string | null
  created_at: string
  sent_at: string | null
  settled_at: string | null
}

/** A cash-out to a Nigerian bank. `live: false` means the sandbox: no money moved. */
export interface CashOut {
  id: string
  object: 'cash_out'
  provider: 'daya' | 'sandbox'
  live: boolean
  state: 'awaiting_deposit' | 'processing' | 'paid' | 'failed'
  usdc: string
  ngn: string
  rate: string
  fee_ngn: string
  bank: { code: string; name: string }
  account_number: string
  account_name: string
  deposit: { address: string; chain: string }
  created_at: string
  updated_at: string
}

export interface CashOutQuote {
  usdc: string
  ngn: string
  rate: string
  fee_ngn: string
  expires_at: string
  provider: 'daya' | 'sandbox'
  live: boolean
}

/** USDC that arrived, or is on its way, from another chain over Circle's CCTP. */
export interface Arrival {
  id: string
  source_name: string
  status: 'waiting' | 'arrived' | 'refused'
  amount: string | null
  mint_tx: string | null
  created_at: string
  updated_at: string
}
