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
CREATE TABLE IF NOT EXISTS spend_keys (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  kind TEXT NOT NULL CHECK (kind IN ('staff', 'agent', 'card')),
  name TEXT NOT NULL,
  public_key TEXT NOT NULL UNIQUE,
  asset TEXT NOT NULL CHECK (asset IN ('USDC', 'EURC')),
  token TEXT NOT NULL,
  "limit" TEXT NOT NULL,
  period TEXT NOT NULL CHECK (period IN ('day', 'week', 'month')),
  max_payment TEXT NOT NULL,
  approval_over TEXT NOT NULL,
  payees TEXT NOT NULL,
  expires_at INTEGER,
  valid_until_ledger INTEGER,
  rule_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'removed')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS spend_keys_business ON spend_keys (business_id);
CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  key_id TEXT NOT NULL REFERENCES spend_keys(id),
  "to" TEXT NOT NULL,
  amount TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  approve_tx TEXT
);
CREATE INDEX IF NOT EXISTS approval_requests_business ON approval_requests (business_id, status);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  intent_id TEXT NOT NULL UNIQUE REFERENCES payment_intents(id),
  number INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  lines TEXT NOT NULL,
  memo TEXT,
  due_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_number ON invoices (business_id, number);
CREATE TABLE IF NOT EXISTS pay_links (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  business_id TEXT NOT NULL REFERENCES businesses(id),
  from_name TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pay_links_intent ON pay_links (intent_id);

-- A batch payout: many people paid in one call to the payout-batch contract. `batch` is the
-- contract's batch id, counted per business, so a retried batch can never pay twice.
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  batch INTEGER NOT NULL,
  name TEXT,
  asset TEXT NOT NULL,
  token TEXT NOT NULL,
  status TEXT NOT NULL,
  lines TEXT NOT NULL,
  idempotency_key TEXT,
  request_hash TEXT,
  tx_hash TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  settled_at INTEGER,
  UNIQUE (business_id, batch),
  UNIQUE (business_id, idempotency_key)
);

-- A cash-out to a Nigerian bank through an off-ramp provider (Daya, or the sandbox).
CREATE TABLE IF NOT EXISTS cash_outs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  provider TEXT NOT NULL,
  live INTEGER NOT NULL,
  ref TEXT NOT NULL,
  usdc TEXT NOT NULL,
  ngn TEXT NOT NULL,
  rate TEXT NOT NULL,
  fee_ngn TEXT NOT NULL,
  bank_code TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  state TEXT NOT NULL,
  deposit_address TEXT NOT NULL,
  deposit_chain TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (business_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS cash_outs_ref ON cash_outs (provider, ref);

-- USDC that arrived from another chain with Circle's CCTP: a burn there, a mint here.
CREATE TABLE IF NOT EXISTS cctp_claims (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  source_domain INTEGER NOT NULL,
  source_tx TEXT NOT NULL,
  status TEXT NOT NULL,
  amount_units TEXT,
  fee_units TEXT,
  mint_tx TEXT,
  problem TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (source_domain, source_tx)
);

-- A charge being paid in naira: a one-time bank account for one exact amount. Once the naira is
-- final, Swipe pays the charge in USDC (settle_tx), at most once: the registry refuses a second.
CREATE TABLE IF NOT EXISTS naira_payments (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  business_id TEXT NOT NULL REFERENCES businesses(id),
  provider TEXT NOT NULL,
  live INTEGER NOT NULL,
  ref TEXT NOT NULL,
  ngn TEXT NOT NULL,
  rate TEXT NOT NULL,
  fee_ngn TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  status TEXT NOT NULL,
  problem TEXT,
  settle_tx TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider, ref)
);
CREATE INDEX IF NOT EXISTS naira_payments_intent ON naira_payments (intent_id);
CREATE INDEX IF NOT EXISTS naira_payments_status ON naira_payments (status);

-- A charge being paid with any coin: a one-time address for one exact amount. Once it is final,
-- Swipe pays the charge through the registry (settle_tx), which takes one payment per charge.
CREATE TABLE IF NOT EXISTS crypto_payments (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  provider TEXT NOT NULL,
  live INTEGER NOT NULL,
  coin_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  chain TEXT NOT NULL,
  network TEXT NOT NULL,
  logo TEXT,
  send TEXT NOT NULL,
  address TEXT NOT NULL,
  memo TEXT,
  seconds INTEGER NOT NULL,
  status TEXT NOT NULL,
  problem TEXT,
  settle_tx TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider, address)
);
CREATE INDEX IF NOT EXISTS crypto_payments_intent ON crypto_payments (intent_id);
CREATE INDEX IF NOT EXISTS crypto_payments_status ON crypto_payments (status);

-- Money a person is adding to a Swipe account: a one-time address for a coin, or a one-time bank
-- account for naira. Once it is final, Swipe credits the account in USDC (credit_tx), at most once.
CREATE TABLE IF NOT EXISTS topups (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  method TEXT NOT NULL,
  provider TEXT NOT NULL,
  live INTEGER NOT NULL,
  ref TEXT NOT NULL,
  memo TEXT,
  details TEXT NOT NULL,
  units TEXT NOT NULL,
  status TEXT NOT NULL,
  credit_tx TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (provider, method, ref)
);
CREATE INDEX IF NOT EXISTS topups_account ON topups (account);
CREATE INDEX IF NOT EXISTS topups_status ON topups (status);

-- Money a person is taking out of a Swipe account, to a bank or another network. The dollars leave
-- in one transfer to Swipe's account (tx); pay_to carries this withdrawal's number.
CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  method TEXT NOT NULL,
  live INTEGER NOT NULL,
  pay_to TEXT NOT NULL UNIQUE,
  details TEXT NOT NULL,
  units TEXT NOT NULL,
  status TEXT NOT NULL,
  tx TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS withdrawals_account ON withdrawals (account);

-- Money going back to a customer. Asking for one moves nothing: the owner's passkey sends it, from
-- the business's own account. event_id names an extra payment (one the charge didn't need); without
-- it the refund is for the payment itself, and counts towards how much of it is left to refund.
CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  event_id TEXT,
  token TEXT NOT NULL,
  amount TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('requested', 'sending', 'refunded', 'canceled')),
  "to" TEXT,
  signed TEXT,
  tx TEXT,
  problem TEXT,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  refunded_at INTEGER,
  UNIQUE (business_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS refunds_intent ON refunds (intent_id);
CREATE INDEX IF NOT EXISTS refunds_status ON refunds (status);

-- Extra secret keys for the business's own apps, beside the one its browser signs in with. An app
-- key takes payments like the first one, but can't make, list or end keys.
CREATE TABLE IF NOT EXISTS app_keys (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS app_keys_business ON app_keys (business_id);

-- A payment link: one address a business can put anywhere and be paid at again and again. Every
-- payment through it is its own payment intent, joined by link_payments. No amount means the
-- customer types it.
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  note TEXT,
  amount TEXT,
  asset TEXT NOT NULL,
  ask_name INTEGER NOT NULL,
  active INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (business_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS link_payments (
  intent_id TEXT PRIMARY KEY REFERENCES payment_intents(id),
  link_id TEXT NOT NULL REFERENCES links(id),
  payer_name TEXT
);
CREATE INDEX IF NOT EXISTS link_payments_link ON link_payments (link_id);
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  link_id TEXT NOT NULL REFERENCES links(id),
  business_id TEXT NOT NULL REFERENCES businesses(id),
  account TEXT NOT NULL,
  payer_name TEXT,
  title TEXT NOT NULL,
  amount TEXT NOT NULL,
  asset TEXT NOT NULL CHECK (asset IN ('USDC', 'EURC')),
  token TEXT NOT NULL,
  every TEXT NOT NULL CHECK (every IN ('day', 'week', 'month')),
  period_ledgers INTEGER NOT NULL,
  public_key TEXT NOT NULL UNIQUE,
  secret TEXT NOT NULL,
  rule_id INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'past_due', 'ended')),
  ended_by TEXT CHECK (ended_by IN ('customer', 'business', 'unpaid')),
  anchor INTEGER NOT NULL,
  cycle INTEGER NOT NULL,
  paid_count INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL,
  next_try_at INTEGER NOT NULL,
  sent_at INTEGER,
  intent_id TEXT,
  problem TEXT,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS subscriptions_due ON subscriptions (status, next_try_at);
CREATE INDEX IF NOT EXISTS subscriptions_business ON subscriptions (business_id, created_at);
CREATE INDEX IF NOT EXISTS subscriptions_account ON subscriptions (account);
