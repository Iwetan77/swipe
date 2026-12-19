import { fromBaseUnits } from '@swipe/sdk'
import { config } from './config.js'
import type { paymentIntents, products } from './db/schema.js'

type Intent = typeof paymentIntents.$inferSelect
type Product = typeof products.$inferSelect

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

/** The public shape of a payment intent. Amounts as exact decimal strings and as base units. */
export function intentJson(i: Intent) {
  return {
    id: i.id,
    object: 'payment_intent' as const,
    status: i.status,
    amount: fromBaseUnits(BigInt(i.amount)),
    amount_units: i.amount,
    asset: i.asset,
    token: i.token,
    description: i.description,
    items: i.items ? JSON.parse(i.items) : null,
    invoice_id: i.invoiceId,
    pay_to: i.payTo,
    checkout_url: `${config.webUrl}/pay/${i.id}`,
    created_at: iso(i.createdAt),
    expires_at: iso(i.expiresAt),
    paid_at: iso(i.paidAt),
    paid_tx: i.paidTx,
    paid_via: i.paidVia,
    payer: i.payer,
  }
}

export function productJson(p: Product) {
  return {
    id: p.id,
    object: 'product' as const,
    name: p.name,
    price: fromBaseUnits(BigInt(p.price)),
    price_units: p.price,
    asset: p.asset,
  }
}
