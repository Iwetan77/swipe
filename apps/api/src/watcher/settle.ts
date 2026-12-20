import type { DatabaseSync } from 'node:sqlite'
import { newId } from '../ids.js'

/** One payment seen on-chain, normalized from either kind of event. */
export interface PaymentEvent {
  /** The RPC event id: unique and stable, so it is our idempotency key. */
  eventId: string
  kind: 'registry' | 'transfer'
  txHash: string
  ledger: number
  /** When the ledger closed (ms). */
  closedAt: number
  /** The token contract the money moved in (asset + issuer, as one id). */
  token: string
  from: string
  /** The account that received the money. */
  to: string
  /** The invoice id: from the registry event, or the muxed id of a plain transfer. */
  invoiceId: bigint | null
  amount: bigint
}

export type Outcome =
  | 'settled'
  | 'duplicate'
  | 'wrong_amount'
  | 'wrong_token'
  | 'expired'
  | 'canceled'
  | 'unknown_invoice'
  | 'not_ours'
  | 'already_seen'

export interface Settlement {
  outcome: Outcome
  intentId?: string
  businessId?: string
}

/**
 * Apply one on-chain payment to Swipe's records, exactly once.
 *
 * Runs synchronously inside one SQLite transaction (node:sqlite is synchronous, so nothing else
 * can interleave): the payment is recorded under its event id, the intent moves to `paid` only
 * if it was still `requires_payment`, and its webhook is queued. Seeing the same event again
 * finds the event id and changes nothing. A second, different payment for a paid intent is
 * recorded as `duplicate` and never settles it twice.
 */
export function settle(sqlite: DatabaseSync, ev: PaymentEvent, now: number): Settlement {
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    const result = settleInTx(sqlite, ev, now)
    sqlite.exec('COMMIT')
    return result
  } catch (err) {
    sqlite.exec('ROLLBACK')
    throw err
  }
}

function settleInTx(sqlite: DatabaseSync, ev: PaymentEvent, now: number): Settlement {
  const seen = sqlite.prepare('SELECT 1 FROM chain_payments WHERE event_id = ?').get(ev.eventId)
  if (seen) return { outcome: 'already_seen' }

  const business = sqlite
    .prepare('SELECT id FROM businesses WHERE account = ? AND invoicing_rule_id IS NOT NULL')
    .get(ev.to) as { id: string } | undefined
  // Money to an account we don't serve: not ours, and not worth a row.
  if (!business) return { outcome: 'not_ours' }

  const intent =
    ev.invoiceId === null
      ? undefined
      : (sqlite
          .prepare(
            'SELECT id, token, amount, status, expires_at FROM payment_intents WHERE business_id = ? AND invoice_id = ?',
          )
          .get(business.id, ev.invoiceId.toString()) as
          | { id: string; token: string; amount: string; status: string; expires_at: number }
          | undefined)

  let outcome: Outcome
  if (!intent) outcome = 'unknown_invoice'
  else if (ev.token !== intent.token) outcome = 'wrong_token'
  else if (ev.amount !== BigInt(intent.amount)) outcome = 'wrong_amount'
  else if (intent.status === 'paid') outcome = 'duplicate'
  // Money for a charge the business cancelled: recorded for the business to send back.
  else if (intent.status === 'canceled') outcome = 'canceled'
  else if (ev.kind === 'transfer' && ev.closedAt > intent.expires_at) outcome = 'expired'
  else {
    // The only place an intent becomes paid. The status guard makes it happen once.
    const changed = sqlite
      .prepare(
        `UPDATE payment_intents
           SET status = 'paid', paid_at = ?, paid_tx = ?, paid_ledger = ?, payer = ?, paid_via = ?
         WHERE id = ? AND status IN ('requires_payment', 'expired')`,
      )
      .run(ev.closedAt, ev.txHash, ev.ledger, ev.from, ev.kind, intent.id)
    outcome = changed.changes === 1 ? 'settled' : 'duplicate'
  }

  sqlite
    .prepare(
      `INSERT INTO chain_payments
         (event_id, intent_id, business_id, kind, tx_hash, ledger, "from", token, amount, invoice_id, outcome, seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ev.eventId,
      intent?.id ?? null,
      business.id,
      ev.kind,
      ev.txHash,
      ev.ledger,
      ev.from,
      ev.token,
      ev.amount.toString(),
      ev.invoiceId?.toString() ?? null,
      outcome,
      now,
    )

  if (outcome === 'settled' && intent) {
    // One delivery per intent and event type; the unique index makes a second insert a no-op.
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO webhook_deliveries
           (id, business_id, intent_id, type, payload, attempts, next_attempt_at)
         VALUES (?, ?, ?, 'payment_intent.paid', ?, 0, ?)`,
      )
      .run(
        newId('evt'),
        business.id,
        intent.id,
        JSON.stringify({ created: Math.floor(now / 1000) }),
        now,
      )
  }
  return { outcome, intentId: intent?.id, businessId: business.id }
}
