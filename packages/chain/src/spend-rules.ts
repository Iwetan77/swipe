import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk'

/*
 * A spend key's rules in the form the spend policy contract reads them. Browser-safe: the
 * dashboard encodes them when the owner adds a key with their passkey.
 */

/** A key's rules, as the spend policy stores them. Amounts are token base units. */
export interface SpendRules {
  /** Most the key may spend per period. */
  limit: bigint
  /** Period length in ledgers (~5s each). */
  periodLedgers: number
  /** No single payment above this, approved or not. 0n for no cap. */
  maxPayment: bigint
  /** One payment above this needs the owner's approval. 0n for none. */
  approvalOver: bigint
  /** Who the key may pay (G... or C... addresses). Empty means anyone. */
  payees: string[]
}

/** About a day in ledgers. */
export const LEDGERS_PER_DAY = 17_280

/** The `KeyRules` struct as the contract decodes it: a map with its fields in name order. */
export function rulesScVal(r: SpendRules): xdr.ScVal {
  const field = (name: string, val: xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val })
  return xdr.ScVal.scvMap([
    field('approval_over', nativeToScVal(r.approvalOver, { type: 'i128' })),
    field('limit', nativeToScVal(r.limit, { type: 'i128' })),
    field('max_payment', nativeToScVal(r.maxPayment, { type: 'i128' })),
    field('payees', xdr.ScVal.scvVec(r.payees.map((p) => new Address(p).toScVal()))),
    field('period_ledgers', nativeToScVal(r.periodLedgers, { type: 'u32' })),
  ])
}

/** How often a subscription is paid. */
export type Every = 'day' | 'week' | 'month'

/**
 * How long the chain makes a subscription wait between payments, in ledgers. A little under the
 * real day, week or month, since ledgers don't keep exact time: a payment on time is never
 * refused, and a second one soon after it always is.
 */
export const SUBSCRIPTION_LEDGERS: Record<Every, number> = {
  day: Math.round(LEDGERS_PER_DAY * 0.9),
  week: LEDGERS_PER_DAY * 6,
  month: LEDGERS_PER_DAY * 25,
}

/** What a subscription's key may do: pay this one business, this much, once a period. */
export const subscriptionRules = (s: {
  amount: bigint
  payee: string
  periodLedgers: number
}): SpendRules => ({
  limit: s.amount,
  periodLedgers: s.periodLedgers,
  maxPayment: s.amount,
  approvalOver: 0n,
  payees: [s.payee],
})
