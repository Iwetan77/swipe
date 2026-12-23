import { createHash } from 'node:crypto'
import { micros, type NairaProvider, naira, nairaFor } from './provider.js'

/** Naira for a dollar in practice. Not a market rate. */
const RATE = '1550.00'

/**
 * The practice bank: the steps a customer goes through, with a made-up account number that no bank
 * holds. Testnet only. "I've sent it" stands in for the transfer.
 */
export function practiceNaira(now: () => number): NairaProvider {
  return {
    name: 'practice',
    live: false,
    async open({ units, idempotencyKey }) {
      const id = createHash('sha256').update(idempotencyKey).digest('hex')
      const { pay, fee } = nairaFor(units, micros(RATE) as bigint, 10_000n, 100_000_000n)
      return {
        ref: `practice_${id.slice(0, 24)}`,
        bankName: 'Practice Bank',
        // Ten digits like a real one, starting 0000 so it can't be mistaken for one.
        accountNumber: `0000${(Number.parseInt(id.slice(24, 34), 16) % 1_000_000).toString().padStart(6, '0')}`,
        accountName: 'SWIPE PRACTICE',
        ngn: naira(pay),
        rate: RATE,
        feeNgn: naira(fee),
        expiresAt: now() + 30 * 60_000,
      }
    },
    state: async () => 'waiting',
    simulate: async () => 'completed',
  }
}
