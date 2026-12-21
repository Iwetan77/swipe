import { createHash } from 'node:crypto'
import {
  type Bank,
  type CashOutState,
  MIN_NGN,
  OffRampError,
  type OffRampProvider,
} from './provider.js'

/*
 * The sandbox off-ramp: the same steps as a real cash-out with made-up money. A fixed rate, a
 * short list of real Nigerian bank codes, a made-up account name, and a cash-out that "pays" a
 * minute after it starts. Nothing leaves the business's account.
 */

const BANKS: Bank[] = [
  { code: '044', name: 'Access Bank' },
  { code: '058', name: 'Guaranty Trust Bank' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '057', name: 'Zenith Bank' },
  { code: '033', name: 'United Bank for Africa' },
  { code: '50211', name: 'Kuda Microfinance Bank' },
  { code: '999992', name: 'OPay' },
  { code: '50515', name: 'Moniepoint Microfinance Bank' },
]

/** Naira per USDC in the sandbox. Not a market rate. */
const RATE = 1550
/** Daya's bank transfer fee: 1%, at most ₦100. */
const fee = (ngn: number) => Math.min(ngn * 0.01, 100)

const naira = (n: number) => n.toFixed(2)

export function sandboxOffRamp(now: () => number): OffRampProvider {
  const started = new Map<string, number>()
  return {
    name: 'sandbox',
    live: false,

    async banks() {
      return BANKS
    },

    async resolveAccount(bankCode, accountNumber) {
      if (!BANKS.some((b) => b.code === bankCode)) throw new OffRampError(404, 'No such bank.')
      if (!/^\d{10}$/.test(accountNumber))
        throw new OffRampError(422, 'A Nigerian account number has 10 digits.')
      return `SANDBOX ACCOUNT ${accountNumber.slice(-4)}`
    },

    async quote(usdc) {
      const gross = Number(usdc) * RATE
      const ngn = gross - fee(gross)
      if (!(ngn >= MIN_NGN))
        throw new OffRampError(422, `That is under ₦${MIN_NGN} after fees. Cash out a little more.`)
      return {
        usdc,
        ngn: naira(ngn),
        rate: naira(RATE),
        fee_ngn: naira(fee(gross)),
        expires_at: new Date(now() + 30 * 60_000).toISOString(),
      }
    },

    async start({ idempotencyKey }) {
      const ref = `sbx_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 24)}`
      if (!started.has(ref)) started.set(ref, now())
      return {
        ref,
        deposit_address: 'sandbox: no deposit is taken',
        deposit_chain: 'sandbox',
        state: 'processing',
      }
    },

    async state(ref): Promise<CashOutState> {
      const at = started.get(ref)
      if (at === undefined) return 'paid' // started before this process: long done
      return now() - at > 60_000 ? 'paid' : 'processing'
    },
  }
}
