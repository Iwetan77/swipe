import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * Swipe's records. Amounts are integer base units stored as TEXT (SQLite integers stop at
 * 2^63, and we never want a float anywhere near money); code converts them with BigInt().
 */

/** A business: its smart account, its API key, and the scoped key Swipe uses to issue invoices. */
export const businesses = sqliteTable('businesses', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** The business's smart account (C...), where payments land. */
  account: text('account').notNull(),
  /** sha256 of the secret API key; the key itself is shown once. */
  apiKeyHash: text('api_key_hash').notNull().unique(),
  /**
   * Ed25519 secret of the business's invoicing key. On-chain it is a signer on a context rule
   * that only covers the invoice registry, so it can create and cancel invoices but not move money.
   */
  invoicingSecret: text('invoicing_secret').notNull(),
  /** The context rule id that holds the invoicing key; null until the business has added it. */
  invoicingRuleId: integer('invoicing_rule_id'),
  webhookUrl: text('webhook_url'),
  webhookSecret: text('webhook_secret').notNull(),
  createdAt: integer('created_at').notNull(),
})

/** Things a business sells, priced server-side so a checkout can't change the price. */
export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  name: text('name').notNull(),
  /** Price in base units of `asset`. */
  price: text('price').notNull(),
  asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
  createdAt: integer('created_at').notNull(),
})

export type IntentStatus = 'requires_payment' | 'paid' | 'expired' | 'canceled'

/** A request to be paid: one invoice on-chain, one muxed address, one settlement. */
export const paymentIntents = sqliteTable(
  'payment_intents',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id').notNull(),
    /** The 64-bit invoice id, shared by the registry invoice and the muxed address. */
    invoiceId: text('invoice_id').notNull(),
    asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
    /** The asset's contract id: the only token a payment may arrive in (asset *and* issuer). */
    token: text('token').notNull(),
    amount: text('amount').notNull(),
    description: text('description'),
    /** JSON: [{ productId, name, quantity, unitPrice }] when built from the catalogue. */
    items: text('items'),
    /** W... address: the business's account with this invoice's id inside it. */
    payTo: text('pay_to').notNull(),
    status: text('status').$type<IntentStatus>().notNull(),
    /** Whether the invoice exists in the registry yet (so Swipe checkout can pay it). */
    onChain: integer('on_chain', { mode: 'boolean' }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    /** sha256 of the creating request body, to tell a retry from a different request. */
    requestHash: text('request_hash').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    paidAt: integer('paid_at'),
    paidTx: text('paid_tx'),
    paidLedger: integer('paid_ledger'),
    payer: text('payer'),
    paidVia: text('paid_via', { enum: ['registry', 'transfer'] }),
    /** Where the business's app wants the customer sent after paying, or after giving up. */
    successUrl: text('success_url'),
    cancelUrl: text('cancel_url'),
    /** JSON the business's app attached, e.g. its own order number. Only the business sees it. */
    metadata: text('metadata'),
    /** JSON: how the business's app wants this payment's checkout to look. */
    appearance: text('appearance'),
    /** The naira or coin payment Swipe paid this charge for. Set once, before the money moves. */
    settledBy: text('settled_by'),
    /** How much of it has gone back to the customer, in base units. Null when nothing has. */
    refunded: text('refunded'),
    /** The subscription it is one payment of. */
    subscriptionId: text('subscription_id'),
  },
  (t) => [
    uniqueIndex('intent_idempotency').on(t.businessId, t.idempotencyKey),
    uniqueIndex('intent_invoice').on(t.businessId, t.invoiceId),
  ],
)

/**
 * Every on-chain payment the watcher saw for a business, keyed by the RPC event id so seeing an
 * event twice changes nothing. `outcome` says what Swipe did with it.
 */
export const chainPayments = sqliteTable('chain_payments', {
  eventId: text('event_id').primaryKey(),
  intentId: text('intent_id'),
  businessId: text('business_id').notNull(),
  kind: text('kind', { enum: ['registry', 'transfer'] }).notNull(),
  txHash: text('tx_hash').notNull(),
  ledger: integer('ledger').notNull(),
  from: text('from').notNull(),
  token: text('token').notNull(),
  amount: text('amount').notNull(),
  invoiceId: text('invoice_id'),
  /** settled | duplicate (already paid) | wrong_amount | wrong_token | expired | unknown_invoice */
  outcome: text('outcome').notNull(),
  seenAt: integer('seen_at').notNull(),
})

/** One webhook per intent per event type; the worker retries until the endpoint answers 2xx. */
export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id').notNull(),
    /** What it is about: a payment intent, or a refund (re_...). */
    intentId: text('intent_id').notNull(),
    type: text('type').notNull(),
    payload: text('payload').notNull(),
    attempts: integer('attempts').notNull(),
    nextAttemptAt: integer('next_attempt_at').notNull(),
    deliveredAt: integer('delivered_at'),
    lastError: text('last_error'),
  },
  (t) => [uniqueIndex('delivery_once').on(t.intentId, t.type)],
)

/** Small key/value state, e.g. the watcher's last processed ledger. */
export const kv = sqliteTable('kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

export type KeyKind = 'staff' | 'agent' | 'card'
export type KeyStatus = 'pending' | 'active' | 'removed'
export type KeyPeriod = 'day' | 'week' | 'month'

/**
 * Spend keys: staff, agent and card keys on the business's smart account. The rules live
 * on-chain in the spend policy; this row is the business's own record of each key (name,
 * kind, which rule it is). Swipe never stores a spend key's secret: it is shown once.
 */
export const spendKeys = sqliteTable('spend_keys', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  kind: text('kind').$type<KeyKind>().notNull(),
  name: text('name').notNull(),
  /** The key's Ed25519 public key (G...). */
  publicKey: text('public_key').notNull().unique(),
  asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
  token: text('token').notNull(),
  /** The rules as asked for at creation; the chain's copy is the one that counts. */
  limit: text('limit').notNull(),
  period: text('period').$type<KeyPeriod>().notNull(),
  maxPayment: text('max_payment').notNull(),
  approvalOver: text('approval_over').notNull(),
  /** JSON array of payee addresses; empty means anyone. */
  payees: text('payees').notNull(),
  /** Unix ms the key stops working, or null; and the ledger that maps to on-chain. */
  expiresAt: integer('expires_at'),
  validUntilLedger: integer('valid_until_ledger'),
  /** The context rule that holds the key; null until the owner adds it with their passkey. */
  ruleId: integer('rule_id'),
  status: text('status').$type<KeyStatus>().notNull(),
  createdAt: integer('created_at').notNull(),
})

export type ApprovalStatus = 'pending' | 'approved' | 'declined'

/** A key holder asking the owner to approve one payment above the key's threshold. */
export const approvalRequests = sqliteTable('approval_requests', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  keyId: text('key_id').notNull(),
  to: text('to').notNull(),
  amount: text('amount').notNull(),
  note: text('note'),
  status: text('status').$type<ApprovalStatus>().notNull(),
  createdAt: integer('created_at').notNull(),
  decidedAt: integer('decided_at'),
  /** The owner's on-chain `approve` transaction. */
  approveTx: text('approve_tx'),
})

/**
 * An invoice: who it's for, what it's for, and when it's due. The money side is an ordinary
 * payment intent (registry invoice + muxed address), so every way of paying a charge works.
 */
export const invoices = sqliteTable('invoices', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  intentId: text('intent_id').notNull(),
  /** 1, 2, 3… per business: shown as INV-0001. */
  number: integer('number').notNull(),
  customerName: text('customer_name').notNull(),
  customerEmail: text('customer_email'),
  /** JSON: [{ description, quantity, unit_amount_units }]. */
  lines: text('lines').notNull(),
  memo: text('memo'),
  dueAt: integer('due_at').notNull(),
  createdAt: integer('created_at').notNull(),
})

/**
 * "Someone else pays": a link the person billed sends to whoever will pay for them. It opens
 * the same checkout with their name on it, for 24 hours.
 */
export const payLinks = sqliteTable('pay_links', {
  id: text('id').primaryKey(),
  intentId: text('intent_id').notNull(),
  businessId: text('business_id').notNull(),
  fromName: text('from_name').notNull(),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
})

/** One line of a payout, as stored (JSON in payouts.lines). `result` is null until settled. */
export interface PayoutLineRow {
  to: string
  amount_units: string
  label: string | null
  result: 'paid' | 'failed' | null
}

export const payouts = sqliteTable('payouts', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  batch: integer('batch').notNull(),
  name: text('name'),
  asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
  token: text('token').notNull(),
  /** draft: made, not signed. sent: submitted, results not read yet. settled: every line known. */
  status: text('status', { enum: ['draft', 'sent', 'settled'] }).notNull(),
  lines: text('lines').notNull(),
  idempotencyKey: text('idempotency_key'),
  requestHash: text('request_hash'),
  txHash: text('tx_hash'),
  createdAt: integer('created_at').notNull(),
  sentAt: integer('sent_at'),
  settledAt: integer('settled_at'),
  /** When the owner was last given it to sign: it may have gone out even if nobody said so. */
  preparedAt: integer('prepared_at'),
})

export const cashOuts = sqliteTable('cash_outs', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  provider: text('provider', { enum: ['daya', 'sandbox'] }).notNull(),
  live: integer('live', { mode: 'boolean' }).notNull(),
  ref: text('ref').notNull(),
  usdc: text('usdc').notNull(),
  ngn: text('ngn').notNull(),
  rate: text('rate').notNull(),
  feeNgn: text('fee_ngn').notNull(),
  bankCode: text('bank_code').notNull(),
  bankName: text('bank_name').notNull(),
  accountNumber: text('account_number').notNull(),
  accountName: text('account_name').notNull(),
  state: text('state', {
    enum: ['awaiting_deposit', 'processing', 'paid', 'failed'],
  }).notNull(),
  depositAddress: text('deposit_address').notNull(),
  depositChain: text('deposit_chain').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const cctpClaims = sqliteTable('cctp_claims', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  sourceDomain: integer('source_domain').notNull(),
  sourceTx: text('source_tx').notNull(),
  /** waiting: on its way (Circle hasn't attested, or the mint isn't in yet). arrived: the USDC
   * is in the account. refused: the attested message doesn't pay this account. */
  status: text('status', { enum: ['waiting', 'arrived', 'refused'] }).notNull(),
  /** In 7-decimal units: what was burned until it arrives, then what arrived after Circle's fee. */
  amountUnits: text('amount_units'),
  feeUnits: text('fee_units'),
  /** Swipe's mint transaction; null if someone else submitted it first. */
  mintTx: text('mint_tx'),
  problem: text('problem'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const nairaPayments = sqliteTable('naira_payments', {
  id: text('id').primaryKey(),
  intentId: text('intent_id').notNull(),
  businessId: text('business_id').notNull(),
  provider: text('provider', { enum: ['daya', 'practice'] }).notNull(),
  live: integer('live', { mode: 'boolean' }).notNull(),
  ref: text('ref').notNull(),
  ngn: text('ngn').notNull(),
  rate: text('rate').notNull(),
  feeNgn: text('fee_ngn').notNull(),
  bankName: text('bank_name').notNull(),
  accountNumber: text('account_number').notNull(),
  accountName: text('account_name').notNull(),
  /** waiting, received and review follow the bank. settling: the naira is final and Swipe is
   * paying the charge. settled: paid. returning: the naira came but the charge was already closed. */
  status: text('status', {
    enum: [
      'waiting',
      'received',
      'review',
      'settling',
      'settled',
      'returning',
      'failed',
      'expired',
    ],
  }).notNull(),
  problem: text('problem'),
  settleTx: text('settle_tx'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const cryptoPayments = sqliteTable('crypto_payments', {
  id: text('id').primaryKey(),
  intentId: text('intent_id').notNull(),
  provider: text('provider', { enum: ['near', 'practice'] }).notNull(),
  live: integer('live', { mode: 'boolean' }).notNull(),
  coinId: text('coin_id').notNull(),
  symbol: text('symbol').notNull(),
  chain: text('chain').notNull(),
  network: text('network').notNull(),
  logo: text('logo'),
  /** How much of the coin to send, as a decimal string. */
  send: text('send').notNull(),
  address: text('address').notNull(),
  memo: text('memo'),
  /** How long it usually takes to arrive. */
  seconds: integer('seconds').notNull(),
  /** settling: the dollars are in and Swipe is paying the charge. settled: paid. returning: they
   * came but could not pay it. refunded: the coins never became dollars. */
  status: text('status', {
    enum: ['waiting', 'arriving', 'settling', 'settled', 'returning', 'refunded', 'expired'],
  }).notNull(),
  problem: text('problem'),
  settleTx: text('settle_tx'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const topups = sqliteTable('topups', {
  id: text('id').primaryKey(),
  account: text('account').notNull(),
  method: text('method', { enum: ['crypto', 'naira'] }).notNull(),
  provider: text('provider', { enum: ['near', 'daya', 'practice'] }).notNull(),
  live: integer('live', { mode: 'boolean' }).notNull(),
  /** Where the money goes in: the coin's one-time address, or the bank side's account id. */
  ref: text('ref').notNull(),
  memo: text('memo'),
  /** What the person was shown, as JSON: the coin and amount, or the bank account and naira. */
  details: text('details').notNull(),
  /** USDC base units: expected at first, then what arrived. Only the second is ever credited. */
  units: text('units').notNull(),
  /** crediting: the money is final and Swipe is passing it on. credited: it is in the account. */
  status: text('status', {
    enum: ['waiting', 'arriving', 'review', 'crediting', 'credited', 'refunded', 'expired'],
  }).notNull(),
  creditTx: text('credit_tx'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const withdrawals = sqliteTable('withdrawals', {
  id: text('id').primaryKey(),
  account: text('account').notNull(),
  method: text('method', { enum: ['crypto', 'bank'] }).notNull(),
  live: integer('live', { mode: 'boolean' }).notNull(),
  /** Swipe's account with this withdrawal's number inside it. */
  payTo: text('pay_to').notNull(),
  /** What the person was shown, as JSON: the coin and address, or the bank and naira. */
  details: text('details').notNull(),
  units: text('units').notNull(),
  /** The signed call as it was sent, to find it on the chain if its answer never came. */
  signed: text('signed'),
  /** waiting: not signed. sending: on its way to the chain. sent: the dollars have left the
   * account. done: delivered. failed: the dollars never left. */
  status: text('status', { enum: ['waiting', 'sending', 'sent', 'done', 'failed'] }).notNull(),
  tx: text('tx'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** Money going back to a customer. Only the owner's passkey sends it. */
export const refunds = sqliteTable('refunds', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  intentId: text('intent_id').notNull(),
  /** The extra payment it returns (chain_payments.event_id); null for the charge's own payment. */
  eventId: text('event_id'),
  token: text('token').notNull(),
  amount: text('amount').notNull(),
  reason: text('reason'),
  /** requested: waiting for the owner. sending: signed, on its way to the chain. */
  status: text('status', { enum: ['requested', 'sending', 'refunded', 'canceled'] }).notNull(),
  /** Where it goes. Set when the owner is given it to sign. */
  to: text('to'),
  /** The signed call as it was sent, to find it on the chain if its answer never came. */
  signed: text('signed'),
  tx: text('tx'),
  /** Why the last try didn't go through, in words for the owner. */
  problem: text('problem'),
  idempotencyKey: text('idempotency_key').notNull(),
  requestHash: text('request_hash').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  refundedAt: integer('refunded_at'),
})

/** A secret key for one of the business's own apps. Only its hash is kept. */
export const appKeys = sqliteTable('app_keys', {
  id: text('id').primaryKey(),
  businessId: text('business_id').notNull(),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  /** Its last four characters, to tell keys apart. */
  hint: text('hint').notNull(),
  createdAt: integer('created_at').notNull(),
  usedAt: integer('used_at'),
})

/** A payment link: one address a business shares anywhere and is paid at again and again. */
export const links = sqliteTable(
  'links',
  {
    id: text('id').primaryKey(),
    businessId: text('business_id').notNull(),
    /** The end of the link's address: the title in plain letters and a few random ones. */
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    note: text('note'),
    /** Base units, or null when the customer types the amount. */
    amount: text('amount'),
    asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
    askName: integer('ask_name', { mode: 'boolean' }).notNull(),
    /** How often each customer pays; null for once. */
    every: text('every', { enum: ['day', 'week', 'month'] }),
    active: integer('active', { mode: 'boolean' }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('link_idempotency').on(t.businessId, t.idempotencyKey)],
)

/** Which link a payment came through, and the name its payer gave. */
export const linkPayments = sqliteTable('link_payments', {
  intentId: text('intent_id').primaryKey(),
  linkId: text('link_id').notNull(),
  payerName: text('payer_name'),
})

/**
 * A customer paying a business regularly. The key belongs to a rule on the customer's own account
 * that can pay this business alone, at most `amount` each period, and that they can remove.
 */
export const subscriptions = sqliteTable('subscriptions', {
  id: text('id').primaryKey(),
  linkId: text('link_id').notNull(),
  businessId: text('business_id').notNull(),
  account: text('account').notNull(),
  payerName: text('payer_name'),
  title: text('title').notNull(),
  amount: text('amount').notNull(),
  asset: text('asset', { enum: ['USDC', 'EURC'] }).notNull(),
  token: text('token').notNull(),
  every: text('every', { enum: ['day', 'week', 'month'] }).notNull(),
  periodLedgers: integer('period_ledgers').notNull(),
  publicKey: text('public_key').notNull().unique(),
  secret: text('secret').notNull(),
  ruleId: integer('rule_id'),
  /** pending: the customer hasn't said yes yet. */
  status: text('status', { enum: ['pending', 'active', 'past_due', 'ended'] }).notNull(),
  endedBy: text('ended_by', { enum: ['customer', 'business', 'unpaid'] }),
  /** When it began. Every due date counts from here, so months keep their day. */
  anchor: integer('anchor').notNull(),
  /** Which period is next to be paid, from 0. */
  cycle: integer('cycle').notNull(),
  paidCount: integer('paid_count').notNull().default(0),
  dueAt: integer('due_at').notNull(),
  nextTryAt: integer('next_try_at').notNull(),
  /** When this cycle's payment was last sent to the network. */
  sentAt: integer('sent_at'),
  /** This cycle's payment, once it is open. */
  intentId: text('intent_id'),
  problem: text('problem'),
  createdAt: integer('created_at').notNull(),
  endedAt: integer('ended_at'),
})
