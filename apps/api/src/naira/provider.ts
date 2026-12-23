/*
 * Paying in naira. The customer sends an exact naira amount to a one-time Nigerian bank account;
 * once that naira is final, Swipe pays the charge in USDC from its own balance, on Stellar,
 * through the invoice registry. The business gets the same dollars as from any other customer.
 *
 * The bank side goes through one provider: `daya.ts` speaks Daya's API; `practice.ts` stands in
 * when no Daya key is set on testnet. In practice no naira moves; the dollars still settle on
 * testnet.
 */

export type NairaState =
  /** Nothing has arrived. */
  | 'waiting'
  /** The bank has it, but it isn't final. */
  | 'received'
  /** The bank is checking it. */
  | 'review'
  /** Final: Swipe may pay the charge. */
  | 'completed'
  | 'failed'

export interface NairaAccount {
  /** The provider's id for this account. */
  ref: string
  bankName: string
  accountNumber: string
  accountName: string
  /** The exact naira to send, as a decimal string. */
  ngn: string
  /** Naira for one dollar, as a decimal string. */
  rate: string
  /** The bank charge already inside `ngn`. */
  feeNgn: string
  expiresAt: number
}

export interface NairaProvider {
  readonly name: 'daya' | 'practice'
  /** false: no real naira moves (Daya's sandbox, or practice). */
  readonly live: boolean
  /** Open a one-time account that takes the naira for this many USDC base units (7 decimals). */
  open(input: { units: bigint; idempotencyKey: string }): Promise<NairaAccount>
  state(ref: string, openedAt: number): Promise<NairaState>
  /** Where no real naira moves: pretend the customer sent it. Returns the state it leads to. */
  simulate?(ref: string): Promise<NairaState>
}

const MICRO = 1_000_000n

/** "1545.5" or 1545.5 as millionths. Digits past the sixth are dropped. */
export function micros(v: unknown): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v ?? '').trim())
  return m?.[1] ? BigInt(m[1]) * MICRO + BigInt((m[2] ?? '').slice(0, 6).padEnd(6, '0')) : null
}

/** Millionths as naira with kobo, "1545.50". */
export function naira(m: bigint): string {
  const kobo = (m + 9_999n) / 10_000n
  return `${kobo / 100n}.${(kobo % 100n).toString().padStart(2, '0')}`
}

const up = (a: bigint, b: bigint) => (a + b - 1n) / b

/**
 * The whole naira to ask for so that at least `units` of USDC (7 decimals) are left once the bank
 * has taken its fee: a share of the transfer, up to a cap. `rate` and `cap` are millionths of a
 * naira; `feePpm` is the share in parts per million.
 */
export function nairaFor(units: bigint, rate: bigint, feePpm: bigint, cap: bigint) {
  const needed = up(units * rate, 10_000_000n)
  const byShare = feePpm < MICRO ? up(needed * MICRO, MICRO - feePpm) : needed + cap
  const fee = (pay: bigint) => {
    const share = up(pay * feePpm, MICRO)
    return share < cap ? share : cap
  }
  let pay = up(byShare < needed + cap ? byShare : needed + cap, MICRO) * MICRO
  while (pay - fee(pay) < needed) pay += MICRO
  return { pay, fee: fee(pay) }
}
