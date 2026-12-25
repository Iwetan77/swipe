'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { MoneyNav, PageHead } from '@/components/shell'
import { api, type PaymentLink } from '@/lib/api'
import { dollars, each, sign } from '@/lib/format'
import { useEvents } from '@/lib/session'
import { useKeepAsking } from '@/lib/until-loaded'

/** "3 payments", "1 payment", "No payments yet". */
export const paidTimes = (n: number) =>
  n === 0 ? 'No payments yet' : `${n} payment${n === 1 ? '' : 's'}`

/** Every payment link, newest first, with what each one has brought in. */
export function Links() {
  const [rows, setRows] = useState<PaymentLink[] | null>(null)
  const load = useCallback(async () => {
    const all = await api<{ data: PaymentLink[] }>('/v1/links').catch(() => null)
    if (all) setRows(all.data)
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )
  useKeepAsking(load, rows === null)

  return (
    <div className="payments links">
      <MoneyNav />
      <PageHead title="Payment links" sub="One link, as many customers as you like.">
        <Link href="/dashboard/links/new" className="btn btn-primary">
          <Icon name="plus" size={20} /> New link
        </Link>
      </PageHead>
      {rows === null ? (
        <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <section className="empty">
          <h2>No payment links yet</h2>
          <p>
            Name what you sell and share the link on WhatsApp, Instagram or your site. Everyone who
            opens it can pay you.
          </p>
          <Link href="/dashboard/links/new" className="btn btn-primary">
            Make a link
          </Link>
        </section>
      ) : (
        <ol className="rows">
          {rows.map((l) => (
            <li key={l.id} className="row-item">
              <Link
                href={`/dashboard/links/${l.id}`}
                className="row link-row"
                data-off={!l.active || undefined}
              >
                <span className="row-icon">
                  <Icon name="link" size={18} />
                </span>
                <span className="row-text">
                  <span className="row-title">{l.title}</span>
                  <span className="row-sub">
                    {l.active ? '' : 'Off · '}
                    {l.amount
                      ? `${sign(l.asset)}${dollars(l.amount)} ${l.every ? each(l.every) : 'each'}`
                      : 'They choose how much'}
                    {' · '}
                    {paidTimes(l.paid_count)}
                  </span>
                </span>
                <span className="row-amount">
                  {l.paid_count ? `+${sign(l.asset)}${dollars(l.paid_amount)}` : ''}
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
