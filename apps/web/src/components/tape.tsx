'use client'

import Link from 'next/link'
import type { Arrival, Intent } from '@/lib/api'
import { clock, dollars, sign, statusText, txUrl } from '@/lib/format'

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

/** USDC from another chain, on the tape in the same words as a payment. */
const ARRIVAL: Record<Arrival['status'], { status: string; text: string; look: string }> = {
  waiting: { status: 'requires_payment', text: 'On its way', look: 'On its way' },
  arrived: { status: 'paid', text: 'Arrived', look: 'Paid' },
  refused: { status: 'canceled', text: 'Not received', look: 'Not received' },
}

/**
 * The live tape: payments print out of the slot as they land, newest on top, with a cut line
 * between the hours. A payment that just landed gets a pass of foil. USDC sent from another
 * chain prints here too, the moment Swipe brings it in.
 */
export function Tape({
  intents,
  arrivals = [],
  fresh,
  connected,
}: {
  intents: Intent[]
  arrivals?: Arrival[]
  fresh: Set<string>
  connected: boolean
}) {
  const lines = [
    ...intents.map((intent) => ({ at: intent.paid_at ?? intent.created_at, intent })),
    ...arrivals.map((arrival) => ({
      at: arrival.status === 'arrived' ? arrival.updated_at : arrival.created_at,
      arrival,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const rows: React.ReactNode[] = []
  let lastHour: string | null = null
  for (const line of lines) {
    const { at } = line
    const id = 'intent' in line ? line.intent.id : line.arrival.id
    const hour = hourOf(at)
    if (lastHour !== null && hour !== lastHour)
      rows.push(
        <li key={`cut-${id}`} className="tape-cut" aria-hidden="true">
          <span>{hour}</span>
        </li>,
      )
    lastHour = hour
    if ('arrival' in line) {
      const a = line.arrival
      const look = ARRIVAL[a.status]
      const body = (
        <>
          <span className="tape-time mono">{clock(at)}</span>
          <span className="tape-what">
            <span className="tape-title">From {a.source_name.replace(' Sepolia', '')}</span>
            <span className="tape-from">USDC sent from another chain</span>
          </span>
          <span className="tape-money">
            <span className="tape-amount">{a.amount ? `$${dollars(a.amount)}` : ''}</span>
            <span className="tape-status">{look.text}</span>
          </span>
        </>
      )
      rows.push(
        <li
          key={a.id}
          className="tape-line"
          data-status={look.status}
          data-new={fresh.has(a.id) || undefined}
        >
          {a.mint_tx ? (
            <a href={txUrl(a.mint_tx)} target="_blank" rel="noreferrer">
              {body}
            </a>
          ) : (
            <div>{body}</div>
          )}
        </li>,
      )
      continue
    }
    const intent = line.intent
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
            <span className="tape-amount">{`${sign(intent.asset)}${dollars(intent.amount)}`}</span>
            <span className="tape-status">{statusText[intent.status]}</span>
          </span>
        </Link>
      </li>,
    )
  }

  return (
    <section className="tape" aria-label="Live payments">
      <div className="tape-slot" data-state={connected ? 'live' : 'stale'}>
        <span>{connected ? 'Live' : 'Reconnecting'}</span>
        <span className="tape-mouth" aria-hidden="true" />
      </div>
      <div className="tape-paper">
        <div className="tape-head">
          <span>{lines.length ? 'Printing as payments land' : 'Nothing printed yet'}</span>
          <Link href="/dashboard/payments">See all</Link>
        </div>
        {lines.length ? (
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
