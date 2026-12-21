import type { Bank, CashOutState, OffRampProvider } from './provider.js'
import { OffRampError } from './provider.js'

/*
 * Daya's off-ramp, from its public docs (see docs/daya/README.md for each endpoint's page).
 * Daya takes USDC on Base, not Stellar: a live cash-out needs the USDC moved from Stellar to
 * Base (CCTP) and sent to `deposit_address`. Swipe does not do that crossing yet, so this
 * adapter is written and unit-tested but has not moved real money.
 */

export interface DayaConfig {
  /** https://api.sandbox.daya.co or https://api.daya.co */
  url: string
  apiKey: string
  /** The business's customer on Daya (created and verified on Daya's side). */
  customerId: string
  /** Where the USDC is deposited. Daya's sandbox only takes Ethereum. */
  chain: string
}

type Fetch = typeof fetch

export function dayaOffRamp(cfg: DayaConfig, fetcher: Fetch = fetch): OffRampProvider {
  async function call<T>(method: string, path: string, body?: unknown, idem?: string): Promise<T> {
    const res = await fetcher(`${cfg.url}${path}`, {
      method,
      headers: {
        'X-Api-Key': cfg.apiKey,
        'content-type': 'application/json',
        ...(idem ? { 'X-Idempotency-Key': idem } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as {
      data?: T
      error?: { message?: string }
    } & T
    if (!res.ok) {
      const message = json.error?.message ?? `Daya answered ${res.status}.`
      throw new OffRampError(res.status === 404 ? 404 : res.status < 500 ? 422 : 502, message)
    }
    return (json.data ?? json) as T
  }

  return {
    name: 'daya',
    live: cfg.apiKey.startsWith('daya_sk_live_'),

    async banks() {
      const banks = await call<{ code: string; name: string }[]>('GET', '/v1/banks')
      return banks.map((b): Bank => ({ code: b.code, name: b.name }))
    },

    async resolveAccount(bankCode, accountNumber) {
      const r = await call<{ account_name: string }>('POST', '/v1/banks/resolve', {
        account_number: accountNumber,
        bank_code: bankCode,
      })
      return r.account_name
    },

    async quote(usdc) {
      const q = await call<{
        destination_amount: string
        rate: string
        fees?: { amount: string; currency?: string }[]
        expires_at: string
      }>('POST', '/v1/quotes', {
        source_currency: 'USDC',
        destination_currency: 'NGN',
        source_amount: usdc,
        chain: cfg.chain,
      })
      const fee = (q.fees ?? [])
        .filter((f) => !f.currency || f.currency === 'NGN')
        .reduce((n, f) => n + Number(f.amount), 0)
      return {
        usdc,
        ngn: q.destination_amount,
        rate: q.rate,
        fee_ngn: fee.toFixed(2),
        expires_at: q.expires_at,
      }
    },

    async start({ bankCode, accountNumber, idempotencyKey }) {
      // A rate held for about 30 minutes, then a one-off deposit address that pays it out.
      const rate = await call<{ rate_id: string }>('GET', '/v1/rates?from=NGN&to=USDC&side=SELL')
      const fa = await call<{
        id: string
        status?: string
        instructions?: { address?: string; chain?: string }[]
      }>(
        'POST',
        '/v1/funding-accounts',
        {
          type: 'TEMPORARY',
          rail: 'CRYPTO_ADDRESS',
          customer: { customer_id: cfg.customerId },
          asset: 'USDC',
          chain: cfg.chain,
          settlement_destination: {
            type: 'NGN_PAYOUT',
            rate_id: rate.rate_id,
            destination_bank: { account_number: accountNumber, bank_code: bankCode },
          },
        },
        idempotencyKey,
      )
      const where = fa.instructions?.find((i) => i.address)
      if (!where?.address) throw new OffRampError(502, 'Daya did not give a deposit address.')
      return {
        ref: fa.id,
        deposit_address: where.address,
        deposit_chain: where.chain ?? cfg.chain,
        state: 'awaiting_deposit',
      }
    },

    async state(ref): Promise<CashOutState> {
      // Deposits can't be filtered by funding account, so read recent crypto deposits and pick
      // this one's (list-deposits page). The newest deposit for it decides.
      const list = await call<DayaDeposit[]>('GET', '/v1/deposits?type=CRYPTO_DEPOSIT&limit=200')
      const mine = list
        .filter((d) => d.funding_account_id === ref)
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      return dayaState(mine[0]?.status)
    },
  }
}

/** The fields of a Daya deposit Swipe reads (get-deposit page). */
export interface DayaDeposit {
  id: string
  funding_account_id?: string
  status?: string
  created_at?: string
}

/**
 * A Daya deposit status in Swipe's words. Daya's statuses: RECEIVED, PROCESSING,
 * REQUIRES_REVIEW, COMPLETED, FAILED, REVERSED. Paid only on COMPLETED, the one Daya calls final.
 */
export function dayaState(status: string | undefined): CashOutState {
  switch (status) {
    case undefined:
      return 'awaiting_deposit'
    case 'COMPLETED':
      return 'paid'
    case 'FAILED':
    case 'REVERSED':
      return 'failed'
    default:
      return 'processing'
  }
}

/** What a Daya webhook says about a cash-out: its funding account and new state. */
export function dayaWebhook(
  body: unknown,
): { eventId: string; ref: string; state: CashOutState } | null {
  const e = body as { id?: string; event?: string; data?: DayaDeposit }
  if (!e?.id || !e.event?.startsWith('deposit.') || !e.data?.funding_account_id) return null
  return { eventId: e.id, ref: e.data.funding_account_id, state: dayaState(e.data.status) }
}
