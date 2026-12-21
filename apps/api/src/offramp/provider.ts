/*
 * Cash-out: a business turns its USDC into naira in a Nigerian bank account. Swipe talks to one
 * off-ramp provider through this interface. `daya.ts` speaks Daya's API; `sandbox.ts` stands in
 * when no Daya account is set up, so the flow always runs. A sandbox cash-out moves no money,
 * and every response from it says so (`live: false`).
 */

export interface Bank {
  code: string
  name: string
}

export interface CashOutQuote {
  /** USDC in, as a decimal string. */
  usdc: string
  /** Naira out, after fees, as a decimal string. */
  ngn: string
  /** Naira per USDC before fees. */
  rate: string
  fee_ngn: string
  expires_at: string
}

export type CashOutState = 'awaiting_deposit' | 'processing' | 'paid' | 'failed'

export interface CashOutStarted {
  /** The provider's id for this cash-out (Daya: the funding account id). */
  ref: string
  /** Where the USDC must arrive, and on which chain. */
  deposit_address: string
  deposit_chain: string
  state: CashOutState
}

export interface OffRampProvider {
  readonly name: 'daya' | 'sandbox'
  /** false: nothing real happens. Shown to the business on every cash-out. */
  readonly live: boolean
  banks(): Promise<Bank[]>
  /** The account holder's name, so the business can check it before sending money. */
  resolveAccount(bankCode: string, accountNumber: string): Promise<string>
  quote(usdc: string): Promise<CashOutQuote>
  start(input: {
    usdc: string
    bankCode: string
    accountNumber: string
    idempotencyKey: string
  }): Promise<CashOutStarted>
  state(ref: string): Promise<CashOutState>
}

/** A refusal from the provider, in words a person can act on. */
export class OffRampError extends Error {
  constructor(
    readonly status: 400 | 404 | 422 | 502,
    message: string,
  ) {
    super(message)
  }
}

/** The smallest payout Daya makes: ₦100. */
export const MIN_NGN = 100
