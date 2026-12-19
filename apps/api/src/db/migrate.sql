-- Swipe's schema. Applied at startup; every statement is idempotent.
CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  account TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  invoicing_secret TEXT NOT NULL,
  invoicing_rule_id INTEGER,
  webhook_url TEXT,
  webhook_secret TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- One activated business per account; unactivated claims can't squat an account.
CREATE UNIQUE INDEX IF NOT EXISTS business_account_active ON businesses (account) WHERE invoicing_rule_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  price TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('USDC', 'EURC')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  invoice_id TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('USDC', 'EURC')),
  token TEXT NOT NULL,
  amount TEXT NOT NULL,
  description TEXT,
  items TEXT,
  pay_to TEXT NOT NULL,
  status TEXT NOT NULL,
  on_chain INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER,
  paid_tx TEXT,
  paid_ledger INTEGER,
  payer TEXT,
  paid_via TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS intent_idempotency ON payment_intents (business_id, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS intent_invoice ON payment_intents (business_id, invoice_id);
CREATE TABLE IF NOT EXISTS chain_payments (
  event_id TEXT PRIMARY KEY,
  intent_id TEXT,
  business_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  "from" TEXT NOT NULL,
  token TEXT NOT NULL,
  amount TEXT NOT NULL,
  invoice_id TEXT,
  outcome TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  intent_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  delivered_at INTEGER,
  last_error TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS delivery_once ON webhook_deliveries (intent_id, type);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
