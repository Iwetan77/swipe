import { isMainnet, type SpendKeyState } from '@swipe/chain'
import { fromBaseUnits } from '@swipe/sdk'
import { config } from './config.js'
import type { approvalRequests, paymentIntents, products, spendKeys } from './db/schema.js'

// A payment link names its network when it isn't testnet, so any browser opens it on the right one.
export const checkoutNetwork = isMainnet ? '?network=mainnet' : ''

type Intent = typeof paymentIntents.$inferSelect
type Product = typeof products.$inferSelect
export type KeyRow = typeof spendKeys.$inferSelect
type ApprovalRow = typeof approvalRequests.$inferSelect

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

/** How an app wants a checkout to look, so it matches the app the customer came from. */
export interface Appearance {
  color?: string
  theme?: 'light' | 'dark'
  radius?: number
}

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
    checkout_url: `${config.webUrl}/pay/${i.id}${checkoutNetwork}`,
    created_at: iso(i.createdAt),
    expires_at: iso(i.expiresAt),
    paid_at: iso(i.paidAt),
    paid_tx: i.paidTx,
    paid_via: i.paidVia,
    payer: i.payer,
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
    metadata: i.metadata ? (JSON.parse(i.metadata) as Record<string, string>) : {},
    appearance: i.appearance ? (JSON.parse(i.appearance) as Appearance) : null,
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

const dollars = (units: string | bigint) => fromBaseUnits(BigInt(units))
/** 0 means "no cap" / "no threshold" on-chain; the API says null. */
const optional = (units: string | bigint) => (BigInt(units) === 0n ? null : dollars(units))

/**
 * The public shape of a spend key. `rules` is Swipe's record; `chain` is what the spend policy
 * holds right now (null until the key is on the account), and it is the one that counts.
 */
export function keyJson(k: KeyRow, chain: SpendKeyState | null) {
  return {
    id: k.id,
    object: 'key' as const,
    kind: k.kind,
    name: k.name,
    public_key: k.publicKey,
    asset: k.asset,
    token: k.token,
    status: k.status,
    rule_id: k.ruleId,
    rules: {
      limit: dollars(k.limit),
      period: k.period,
      max_payment: optional(k.maxPayment),
      approval_over: optional(k.approvalOver),
      payees: JSON.parse(k.payees) as string[],
    },
    expires_at: iso(k.expiresAt),
    valid_until_ledger: k.validUntilLedger,
    created_at: iso(k.createdAt),
    chain: chain && {
      frozen: chain.frozen,
      spent: dollars(chain.spent),
      spent_units: chain.spent.toString(),
      left: dollars(chain.rules.limit > chain.spent ? chain.rules.limit - chain.spent : 0n),
      limit: dollars(chain.rules.limit),
      max_payment: optional(chain.rules.maxPayment),
      approval_over: optional(chain.rules.approvalOver),
      payees: chain.rules.payees,
      period_started_ledger: chain.windowStart,
      approvals: chain.approvals.map((a) => ({
        to: a.to,
        amount: dollars(a.amount),
        until_ledger: a.until,
      })),
    },
  }
}

/** The public shape of an approval request, with the key it came from. */
export function approvalJson(r: ApprovalRow, k: KeyRow) {
  return {
    id: r.id,
    object: 'approval_request' as const,
    status: r.status,
    key: { id: k.id, name: k.name, kind: k.kind, public_key: k.publicKey },
    to: r.to,
    amount: dollars(r.amount),
    amount_units: r.amount,
    asset: k.asset,
    note: r.note,
    created_at: iso(r.createdAt),
    decided_at: iso(r.decidedAt),
    approve_tx: r.approveTx,
  }
}
