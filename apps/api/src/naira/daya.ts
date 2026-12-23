import { type DayaAccess, dayaClient } from '../daya-client.js'
import { OffRampError } from '../offramp/provider.js'
import { micros, type NairaProvider, type NairaState, naira, nairaFor } from './provider.js'

/*
 * Naira in through Daya: a TEMPORARY funding account on the NGN_VIRTUAL_ACCOUNT rail, which is a
 * one-time bank account that takes one exact amount. docs/daya/README.md names each page used.
 */

export interface DayaNairaConfig extends DayaAccess {
  /** Swipe's own customer on Daya. The person paying needs no account and no ID check. */
  customerId: string
  /** Where Daya sends the USDC. Empty: it stays in the business's balance on Daya. */
  settlementAddress: string
  settlementChain: string
}

interface FundingAccount {
  id: string
  status?: string
  amount?: string | number
  expires_at?: string
  instructions?: {
    type?: string
    status?: string
    bank_name?: string
    account_number?: string
    account_name?: string
    provider_availability?: { message?: string }
  }[]
}

export interface DayaDepositIn {
  id?: string
  funding_account_id?: string
  status?: string
  settlement_status?: string
  created_at?: string
}

/** A deposit in Swipe's words. It is final only when both the deposit and its settlement are. */
export function nairaState(d: DayaDepositIn | undefined): NairaState {
  if (!d) return 'waiting'
  const status = (d.status ?? '').toUpperCase()
  const settled = (d.settlement_status ?? '').toUpperCase()
  const either = (...s: string[]) => s.includes(status) || s.includes(settled)
  if (either('FAILED', 'REVERSED')) return 'failed'
  if (either('REQUIRES_REVIEW', 'FLAGGED')) return 'review'
  const done = (s: string) => s === 'COMPLETED' || s === 'SETTLED'
  return done(status) && (!settled || done(settled)) ? 'completed' : 'received'
}

export function dayaNaira(
  cfg: DayaNairaConfig,
  opts: { fetcher?: typeof fetch; now?: () => number; wait?: (ms: number) => Promise<void> } = {},
): NairaProvider {
  const call = dayaClient(cfg, opts.fetcher)
  const now = opts.now ?? Date.now
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const live = cfg.apiKey.startsWith('daya_sk_live_')

  const ready = (fa: FundingAccount) =>
    fa.instructions?.find(
      (i) => i.type === 'NGN_VIRTUAL_ACCOUNT' && i.status === 'ACTIVE' && i.account_number,
    )

  return {
    name: 'daya',
    live,

    async open({ units, idempotencyKey }) {
      const [r, f] = await Promise.all([
        call<{ rate_id?: string; rate?: string; expires_at?: string; min_deposit_ngn?: string }>(
          'GET',
          '/v1/rates?from=NGN&to=USDC&side=BUY',
        ),
        call<{ ngn?: { deposit_fee_percent?: string; deposit_fee_cap?: { amount?: string } } }>(
          'GET',
          '/v1/fees',
        ),
      ])
      const rate = micros(r.rate)
      const percent = micros(f.ngn?.deposit_fee_percent)
      const cap = micros(f.ngn?.deposit_fee_cap?.amount)
      const rateEnds = Date.parse(r.expires_at ?? '')
      if (!r.rate_id || !rate || percent === null || cap === null || !(rateEnds > now()))
        throw new OffRampError(502, 'There is no naira rate right now. Try again shortly.')
      const { pay, fee } = nairaFor(units, rate, percent / 100n, cap)
      const least = micros(r.min_deposit_ngn) ?? 0n
      if (pay < least)
        throw new OffRampError(422, `The smallest naira payment is ₦${naira(least)}.`)

      const settlement = cfg.settlementAddress
        ? {
            type: 'ONCHAIN',
            rate_id: r.rate_id,
            destination_asset: 'USDC',
            destination_chain: cfg.settlementChain,
            destination_address: cfg.settlementAddress,
          }
        : { type: 'INTERNAL_BALANCE', rate_id: r.rate_id }
      let fa = await call<FundingAccount>(
        'POST',
        '/v1/funding-accounts',
        {
          type: 'TEMPORARY',
          rail: 'NGN_VIRTUAL_ACCOUNT',
          customer: { customer_id: cfg.customerId },
          currency: 'NGN',
          amount: Number(pay / 1_000_000n),
          settlement_destination: settlement,
        },
        idempotencyKey,
      )
      // The bank takes a few seconds to open the account.
      const { id } = fa
      for (let i = 0; i < 8 && !ready(fa); i++) {
        if (fa.status === 'FAILED' || fa.status === 'DISABLED') break
        await wait(1500)
        fa = await call<FundingAccount>('GET', `/v1/funding-accounts/${id}`)
      }
      const bank = ready(fa)
      // Daya may add kobo to tell payments apart: its amount is the one to send.
      const exact = micros(fa.amount)
      if (!bank?.account_number || exact === null || exact < pay)
        throw new OffRampError(502, 'The bank could not open an account just now. Try again.')
      const ends = Date.parse(fa.expires_at ?? '')
      return {
        ref: id,
        bankName: bank.bank_name ?? 'Bank',
        accountNumber: bank.account_number,
        accountName: bank.account_name ?? '',
        ngn: naira(exact),
        rate: naira(rate),
        feeNgn: naira(fee),
        expiresAt: Math.min(rateEnds, ends || rateEnds),
      }
    },

    async state(ref, openedAt) {
      // Deposits can't be asked for by funding account, so read the ones since it opened.
      const from = encodeURIComponent(new Date(openedAt - 5 * 60_000).toISOString())
      for (let page = 1; page <= 10; page++) {
        const list = await call<DayaDepositIn[]>(
          'GET',
          `/v1/deposits?type=NGN_DEPOSIT&from=${from}&limit=200&page=${page}`,
        )
        const mine = list
          .filter((d) => d.funding_account_id === ref)
          .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
        if (mine[0]) return nairaState(mine[0])
        if (list.length < 200) break
      }
      return 'waiting'
    },

    // Daya's sandbox plays the customer's bank.
    ...(live
      ? {}
      : {
          async simulate(ref: string): Promise<NairaState> {
            await call('POST', '/v1/sandbox/deposits', {
              funding_account_id: ref,
              scenario: 'COMPLETED',
            })
            return 'received'
          },
        }),
  }
}
