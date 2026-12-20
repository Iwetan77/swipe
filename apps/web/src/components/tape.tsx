'use client'

import Link from 'next/link'
import type { Intent } from '@/lib/api'
import { clock, dollars, statusText } from '@/lib/format'

const hourOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit' }).replace(/^(\d+).*/, '$1:00')

const via = (i: Intent) =>
  i.status === 'paid'
    ? i.paid_via === 'transfer'
      ? 'Stellar wallet'
      : 'Swipe'
    : i.status === 'requires_payment'
      ? 'Waiting for the customer'
      : statusText[i.status]

/**
 * The live tape: payments print out of the slot as they land, newest on top, with a cut line
 * between the hours. A payment that just landed gets a pass of foil.
 */
export function Tape({
  intents,
  fresh,
  connected,
}: {
  intents: Intent[]
  fresh: Set<string>
  connected: boolean
}) {
  const rows: React.ReactNode[] = []
  let lastHour: string | null = null
  for (const intent of intents) {
    const at = intent.paid_at ?? intent.created_at
    const hour = hourOf(at)
    if (lastHour !== null && hour !== lastHour)
      rows.push(
        <li key={`cut-${intent.id}`} className="tape-cut" aria-hidden="true">
          <span>{hour}</span>
        </li>,
      )
    lastHour = hour
    rows.push(
      <li
        key={intent.id}
        className="tape-line"
        data-status={intent.status}
        data-new={fresh.has(intent.id) || undefined}
      >
        <Link href={`/dashboard/payments/${intent.id}`}>
          <span className="tape-time mono">{clock(at)}</span>
          <span className="tape-what">
            <span className="tape-title" data-none={intent.description ? undefined : true}>
              {intent.description ?? 'Payment'}
            </span>
            <span className="tape-from">{via(intent)}</span>
          </span>
          <span className="tape-money">
            <span className="tape-amount">${dollars(intent.amount)}</span>
            <span className="tape-status">{statusText[intent.status]}</span>
          </span>
        </Link>
      </li>,
    )
  }

  return (
    <section className="tape" aria-label="Live payments">
      <div className="tape-slot" data-state={connected ? 'live' : 'stale'}>
        <span className="tape-led" />
        <span>{connected ? 'Live' : 'Reconnecting'}</span>
        <span className="tape-mouth" aria-hidden="true" />
      </div>
      <div className="tape-paper">
        <div className="tape-head">
          <span>{intents.length ? 'Printing as payments land' : 'Nothing printed yet'}</span>
          <Link href="/dashboard/payments">See all</Link>
        </div>
        {intents.length ? (
          <ol className="tape-lines">{rows}</ol>
        ) : (
          <div className="tape-empty">
            <p>Your first payment prints right here, the second it lands.</p>
            <Link href="/charge" className="btn btn-primary">
              Start a charge
            </Link>
          </div>
        )}
      </div>
    </section>
  )
}
