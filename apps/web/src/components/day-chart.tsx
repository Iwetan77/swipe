'use client'

import { useState } from 'react'
import type { Summary } from '@/lib/api'
import { units } from '@/lib/format'

const hourLabel = (h: number) =>
  h === 0 ? '12am' : h < 12 ? `${h}am` : h === 12 ? '12pm' : `${h - 12}pm`
const hourShort = (h: number) => String(h % 12 === 0 ? 12 : h % 12)

interface Bar {
  key: string
  /** A label that steps aside on narrow screens, so the ones left can be read. */
  minor?: boolean
  value: bigint
  count: number
  state: 'past' | 'now' | 'future'
  label: string
  tip: string
  top?: string
}

/**
 * The business's day as bars, one per hour: the current hour in card blue and the rest of the
 * day still to come drawn as stubs. Switch to the last fourteen days for the longer view.
 */
export function DayChart({ summary }: { summary: Summary }) {
  const [range, setRange] = useState<'today' | 'days'>('today')
  const now = new Date().getHours()

  let bars: Bar[]
  if (range === 'today') {
    const active = summary.hourly.filter((h) => h.count > 0).map((h) => h.hour)
    const start = Math.min(7, now, ...active)
    const end = Math.min(23, Math.max(18, now + 1, ...active))
    bars = summary.hourly
      .filter((h) => h.hour >= start && h.hour <= end)
      .map((h) => {
        const state = h.hour < now ? 'past' : h.hour === now ? 'now' : 'future'
        return {
          key: String(h.hour),
          minor: state !== 'now' && h.hour !== start && h.hour !== end && h.hour % 3 !== 0,
          value: BigInt(h.total_units),
          count: h.count,
          state,
          label:
            state === 'now'
              ? 'Now'
              : h.hour === start || h.hour === end || h.hour === 12
                ? hourLabel(h.hour)
                : hourShort(h.hour),
          tip: `${hourLabel(h.hour)} to ${hourLabel((h.hour + 1) % 24)}`,
        }
      })
  } else {
    bars = summary.daily.map((d, i) => {
      const date = new Date(`${d.date}T12:00:00`)
      const today = i === summary.daily.length - 1
      return {
        key: d.date,
        value: BigInt(d.total_units),
        count: d.count,
        state: today ? 'now' : 'past',
        label: today ? 'Today' : date.toLocaleDateString('en-GB', { weekday: 'narrow' }),
        tip: date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
      }
    })
  }

  // BigInt has no Math.max.
  let max = 0n
  for (const b of bars) if (b.value > max) max = b.value
  const best = max > 0n ? bars.findIndex((b) => b.value === max) : -1
  for (const [i, b] of bars.entries()) {
    if (b.state === 'now' && range === 'today')
      b.top = b.value > 0n ? `$${units(b.value)} so far` : undefined
    else if (i === best) b.top = `$${units(b.value)}`
  }
  const total = bars.reduce((sum, b) => sum + b.value, 0n)
  const count = bars.reduce((n, b) => n + b.count, 0)

  return (
    <section className="dc" aria-label="Takings over time">
      <div className="dc-head">
        <div>
          <h2>{range === 'today' ? 'The day so far' : 'The last 14 days'}</h2>
          <p>
            {max === 0n
              ? range === 'today'
                ? 'Your day starts with the first payment.'
                : 'Nothing yet. It fills in as payments land.'
              : `$${units(total)} across ${count} ${count === 1 ? 'payment' : 'payments'}`}
          </p>
        </div>
        <fieldset className="seg" aria-label="Range">
          <button type="button" aria-pressed={range === 'today'} onClick={() => setRange('today')}>
            Today
          </button>
          <button type="button" aria-pressed={range === 'days'} onClick={() => setRange('days')}>
            14 days
          </button>
        </fieldset>
      </div>
      <ol
        className="dc-bars"
        data-range={range}
        style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
      >
        {bars.map((b, i) => {
          const height =
            b.state === 'future' || max === 0n
              ? 0
              : Math.max(Number((b.value * 1000n) / max) / 10, b.value > 0n ? 7 : 0)
          return (
            <li
              key={b.key}
              className="dc-bar"
              data-state={b.state}
              data-minor={b.minor || undefined}
              tabIndex={b.state === 'future' ? -1 : 0}
              aria-label={`${b.tip}: $${units(b.value)}, ${b.count} payments`}
            >
              <span className="dc-tip" aria-hidden="true">
                <strong>${units(b.value)}</strong>
                {b.count} {b.count === 1 ? 'payment' : 'payments'}, {b.tip}
              </span>
              <span className="dc-col">
                {b.top ? <span className="dc-top">{b.top}</span> : null}
                {height === 0 ? (
                  <span className="dc-stub" />
                ) : (
                  <span
                    className="dc-fill"
                    style={{ height: `${height}%`, animationDelay: `${i * 30}ms` }}
                  />
                )}
              </span>
              <span className="dc-label">{b.label}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
