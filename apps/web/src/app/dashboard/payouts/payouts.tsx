'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { MoneyNav, PageHead } from '@/components/shell'
import { api, type Payout } from '@/lib/api'
import { dollars, units } from '@/lib/format'

export const payoutName = (p: Payout) => p.name || `Payout ${p.batch}`

const people = (n: number) => (n === 1 ? '1 person' : `${n} people`)

/** One line under a payout's name: who it pays and where it stands. */
export function payoutWhen(p: Payout): string {
  if (p.status === 'draft') return `${people(p.line_count)} · Not sent yet`
  if (p.status === 'sent') return `${people(p.line_count)} · Sending…`
  if (p.failed_count === 0) return `${people(p.paid_count)} paid`
  return `${p.paid_count} of ${p.line_count} paid · ${p.failed_count} not paid`
}

export const symbol = (asset: Payout['asset']) => (asset === 'EURC' ? '€' : '$')

/** Every payout, newest first. */
export function Payouts() {
  const [rows, setRows] = useState<Payout[] | null>(null)

  const load = useCallback(async () => {
    const all = await api<{ data: Payout[] }>('/v1/payouts').catch(() => null)
    if (all) setRows(all.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const paidOut = (rows ?? [])
    .filter((p) => p.asset === 'USDC')
    .reduce(
      (n, p) =>
        n + p.lines.reduce((m, l) => m + (l.result === 'paid' ? BigInt(l.amount_units) : 0n), 0n),
      0n,
    )

  return (
    <div className="payments payouts">
      <MoneyNav />
      <PageHead
        title="Payouts"
        sub={rows?.length ? `$${units(paidOut)} paid out` : 'Pay many people in one go'}
      >
        <Link href="/dashboard/bring-in" className="btn btn-quiet">
          Bring in USDC
        </Link>
        <Link href="/dashboard/cash-out" className="btn btn-quiet">
          Cash out to a bank
        </Link>
        <Link href="/dashboard/payouts/new" className="btn btn-primary">
          <Icon name="plus" size={20} /> New payout
        </Link>
      </PageHead>

      {rows === null ? (
        <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <section className="empty">
          <h2>No payouts yet</h2>
          <p>
            Pay staff, suppliers or refunds from a spreadsheet: one address and amount per row. You
            sign once with your passkey and everyone is paid in one go.
          </p>
          <Link href="/dashboard/payouts/new" className="btn btn-primary">
            Make a payout
          </Link>
        </section>
      ) : (
        <ol className="rows">
          {rows.map((p) => (
            <li key={p.id} className="row-item">
              <Link
                href={`/dashboard/payouts/${p.id}`}
                className="row payout-row"
                data-payout={p.status === 'settled' && p.failed_count ? 'partial' : p.status}
              >
                <span className="row-icon">
                  <Icon name={p.status === 'settled' ? 'check' : 'payout'} size={18} />
                </span>
                <span className="row-text">
                  <span className="row-title">{payoutName(p)}</span>
                  <span className="row-sub">{payoutWhen(p)}</span>
                </span>
                <span className="row-amount">
                  {p.status === 'settled' ? '−' : ''}
                  {symbol(p.asset)}
                  {dollars(p.status === 'settled' ? p.paid_amount : p.amount)}
                </span>
                <span className="row-go" aria-hidden="true">
                  <Icon name="chevron" size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
