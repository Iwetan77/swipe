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
  account: text('account').notNull().unique(),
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
