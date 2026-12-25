'use client'

import { Icon, Odometer } from '@swipe/ui'
import Link from 'next/link'
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react'
import { RechargeCard, wideness } from '@/components/card'
import { DayChart } from '@/components/day-chart'
import { useShopBusiness } from '@/components/shell'
import { Tape } from '@/components/tape'
import { type Arrival, api, type Intent, type Summary } from '@/lib/api'
import { ago, dollars, hourName, units } from '@/lib/format'
import { useEvents } from '@/lib/session'

/**
 * Today, kept live: the total rolls, new payments print on the tape, and the day's bars follow.
 * Events arrive over the stream at once; a poll every few seconds catches anything missed.
 */
export function Overview() {
  const business = useShopBusiness()
  const [summary, setSummary] = useState<Summary | null>(null)
  const [intents, setIntents] = useState<Intent[]>([])
  const [arrivals, setArrivals] = useState<Arrival[]>([])
  const [connected, setConnected] = useState(true)
  const [balance, setBalance] = useState<string | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const seen = useRef<Set<string> | null>(null)
  const [, setNow] = useState(0)

  const tick = useCallback(async () => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    try {
      const [s, list, came] = await Promise.all([
        api<Summary>(`/v1/summary?tz=${encodeURIComponent(tz)}`),
        api<{ data: Intent[] }>('/v1/payment_intents?limit=16'),
        // USDC from other chains (testnet only for now: mainnet answers 404).
        api<{ data: Arrival[] }>('/v1/cctp/arrivals').catch(() => ({ data: [] as Arrival[] })),
      ])
      const first = seen.current === null
      seen.current ??= new Set()
      const everything = [...list.data, ...came.data.slice(0, 8)]
      const landed = everything.filter((i) => !seen.current?.has(`${i.id}:${i.status}`))
      for (const i of everything) seen.current.add(`${i.id}:${i.status}`)
      setSummary(s)
      setIntents(list.data)
      setArrivals(came.data.slice(0, 8))
      setConnected(true)
      if (!first && landed.length) setFresh(new Set(landed.map((i) => i.id)))
    } catch {
      setConnected(false)
    }
    setNow(Date.now()) // keeps "3 min ago" honest
  }, [])

  useEffect(() => {
    void tick()
    const id = setInterval(tick, 4000)
    return () => clearInterval(id)
  }, [tick])
  useEvents(
    useCallback(() => void tick(), [tick]),
    true,
  )

  // Read again whenever a payment or money from another chain lands, so it rolls with the total.
  const paid = summary?.all_time.count
  const came = arrivals.map((a) => a.status).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: what landed is why it is read again
  useEffect(() => {
    api<{ amount: string }>(`/v1/accounts/${business.account}/balance`).then(
      (b) => setBalance(b.amount),
      () => {},
    )
  }, [business.account, paid, came])

  const date = new Date().toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  if (!summary)
    return (
      <div className="ov">
        <OvHead name={business.name} date={date} />
        <div className="ov-total rcard rcard-loading" aria-busy="true" />
      </div>
    )

  const total = units(summary.today.total_units)
  const count = summary.today.count
  // An average is a summary, not a record: shown to the nearest cent (100,000 units).
  const CENT = 100_000n
  const average = count
    ? units(((BigInt(summary.today.total_units) / BigInt(count) + CENT / 2n) / CENT) * CENT)
    : '0.00'
  const busiest = summary.hourly.reduce<Summary['hourly'][number] | null>(
    (best, h) =>
      h.count > 0 && (!best || BigInt(h.total_units) > BigInt(best.total_units)) ? h : best,
    null,
  )

  const steps = [
    { done: true, short: 'Business opened' },
    { done: business.activated, short: 'Swipe can issue invoices' },
    { done: summary.all_time.count > 0, short: 'First payment', cta: 'Start a charge' },
  ]
  const next = steps.find((s) => !s.done)

  return (
    <div className="ov">
      <OvHead name={business.name} date={date} />

      <div className="ov-total">
        <RechargeCard
          issuer="Taken today"
          amount={total}
          asset="USDC"
          invoiceId={null}
          labelledBy="ov-amount"
          denom={<Odometer value={total} />}
        >
          <ul className="ov-stats">
            <li>
              <span>Payments</span>
              <strong>{count}</strong>
            </li>
            <li>
              <span>Average</span>
              <strong style={{ '--wide': wideness(average) } as CSSProperties}>${average}</strong>
            </li>
            <li>
              <span>Network fees</span>
              <strong className="ov-zero">$0.00</strong>
            </li>
          </ul>
          {busiest || summary.last_paid_at || summary.open_intents > 0 ? (
            <div className="ov-chips">
              {busiest ? (
                <span className="chip">Busiest hour, {hourName(busiest.hour)}</span>
              ) : null}
              {summary.last_paid_at ? (
                <span className="chip">Last paid {ago(summary.last_paid_at)}</span>
              ) : null}
              {summary.open_intents > 0 ? (
                <Link href="/dashboard/payments?status=requires_payment" className="chip chip-wait">
                  {summary.open_intents} waiting
                </Link>
              ) : null}
            </div>
          ) : null}
        </RechargeCard>
      </div>

      <section className="ov-balance" aria-labelledby="balance-h">
        <div>
          <h2 id="balance-h">In your account</h2>
          <p className="ov-balance-sum" aria-busy={balance === null}>
            <span>$</span>
            {balance === null ? (
              <span className="ov-balance-wait">0.00</span>
            ) : (
              <Odometer value={dollars(balance)} />
            )}
          </p>
        </div>
        <div className="ov-balance-do">
          <Link href="/dashboard/send" className="btn btn-primary">
            <Icon name="arrow" size={18} /> Withdraw
          </Link>
          <Link href="/dashboard/add-money" className="btn btn-quiet">
            <Icon name="plus" size={18} /> Add money
          </Link>
        </div>
      </section>

      {next ? (
        <section className="setup" aria-label="Get set up">
          <p>
            <strong>
              {steps.filter((s) => s.done).length} of {steps.length} set up
            </strong>
          </p>
          <ol className="setup-steps">
            {steps.map((step) => (
              <li key={step.short} data-done={step.done || undefined}>
                <span className="setup-check" aria-hidden="true">
                  {step.done ? <Icon name="check" size={12} /> : null}
                </span>
                {step.short}
                <span className="vh">{step.done ? ', done' : ', to do'}</span>
              </li>
            ))}
          </ol>
          {next.cta ? (
            <Link href="/charge" className="btn btn-primary btn-small">
              {next.cta} <Icon name="arrow" size={16} />
            </Link>
          ) : (
            <Link href="/start" className="btn btn-primary btn-small">
              Finish setting up <Icon name="arrow" size={16} />
            </Link>
          )}
        </section>
      ) : null}

      <DayChart summary={summary} />

      <Tape intents={intents} arrivals={arrivals} fresh={fresh} connected={connected} />
    </div>
  )
}

function OvHead({ name, date }: { name: string; date: string }) {
  return (
    <header className="ov-head">
      <div className="ov-shop">
        <span className="badge" aria-hidden="true">
          {name.trim().charAt(0).toUpperCase()}
        </span>
        <div>
          <h1>{name}</h1>
          <p>{date}</p>
        </div>
      </div>
      <Link href="/charge" className="btn btn-primary ov-charge">
        <Icon name="tap" size={20} /> New charge
      </Link>
    </header>
  )
}
