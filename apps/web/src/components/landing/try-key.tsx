'use client'

import { Icon, type IconName } from '@swipe/ui'
import { useRef, useState } from 'react'

/*
 * A key to try. The rules run in the same order as the spend policy contract (frozen, the cap
 * for one payment, the owner's approval, then the period's limit), and refusals use its words.
 * All amounts are in cents.
 */

interface DemoKey {
  kind: string
  name: string
  icon: IconName
  limit: number
  period: 'day' | 'week'
  cap: number
  askAbove: number
  buys: { what: string; cents: number }[]
}

const KEYS: [DemoKey, DemoKey, DemoKey] = [
  {
    kind: 'Staff',
    name: 'Tunde, deliveries',
    icon: 'user',
    limit: 5000,
    period: 'day',
    cap: 4000,
    askAbove: 2000,
    buys: [
      { what: 'Flour', cents: 1500 },
      { what: 'Cooking gas', cents: 2800 },
      { what: 'Generator', cents: 18000 },
    ],
  },
  {
    kind: 'AI agent',
    name: 'Pricing agent',
    icon: 'code',
    limit: 100,
    period: 'day',
    cap: 75,
    askAbove: 25,
    buys: [
      { what: 'Market prices', cents: 20 },
      { what: 'Price history', cents: 50 },
      { what: 'Full archive', cents: 900 },
    ],
  },
  {
    kind: 'Card',
    name: 'Market day card',
    icon: 'card',
    limit: 10000,
    period: 'week',
    cap: 6000,
    askAbove: 4000,
    buys: [
      { what: 'Paper bags', cents: 3500 },
      { what: 'Cake tins', cents: 5200 },
      { what: 'Mixer', cents: 24000 },
    ],
  },
]

type Outcome = 'paid' | 'ask' | 'refused'
interface Line {
  id: number
  what: string
  cents: number
  outcome: Outcome
  why: string
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

export function TryKey() {
  const [picked, setPicked] = useState(0)
  const [spent, setSpent] = useState(0)
  const [frozen, setFrozen] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const count = useRef(0)
  const key = KEYS[picked] ?? KEYS[0]
  const left = Math.max(0, key.limit - spent)

  function pick(i: number) {
    setPicked(i)
    setSpent(0)
    setFrozen(false)
    setLines([])
  }

  function print(line: Omit<Line, 'id'>) {
    count.current += 1
    const id = count.current
    setLines((l) => [{ id, ...line }, ...l].slice(0, 3))
  }

  function spend(buy: DemoKey['buys'][number]) {
    if (frozen) return print({ ...buy, outcome: 'refused', why: 'key is frozen' })
    if (buy.cents > key.cap)
      return print({ ...buy, outcome: 'refused', why: 'over the cap for one payment' })
    if (buy.cents > key.askAbove)
      return print({ ...buy, outcome: 'ask', why: "needs the owner's approval" })
    if (spent + buy.cents > key.limit)
      return print({ ...buy, outcome: 'refused', why: 'over the limit for this period' })
    setSpent(spent + buy.cents)
    print({ ...buy, outcome: 'paid', why: 'inside its limits' })
  }

  /** An approval is for one exact payment. It still counts towards what the key has spent. */
  function approve(line: Line) {
    if (frozen) return
    setSpent((s) => s + line.cents)
    setLines((l) =>
      l.map((x) =>
        x.id === line.id ? { ...x, outcome: 'paid', why: 'the owner approved it' } : x,
      ),
    )
  }

  return (
    <div className="kdemo">
      <fieldset className="seg kdemo-kinds">
        <legend className="vh">Kind of key</legend>
        {KEYS.map((k, i) => (
          <button key={k.kind} type="button" aria-pressed={i === picked} onClick={() => pick(i)}>
            {k.kind}
          </button>
        ))}
      </fieldset>

      <div className="kdemo-key" data-frozen={frozen || undefined}>
        <div className="kdemo-top">
          <span className="kdemo-icon">
            <Icon name={frozen ? 'lock' : key.icon} size={22} />
          </span>
          <strong>{key.name}</strong>
          <button
            type="button"
            className="kdemo-freeze"
            aria-pressed={frozen}
            onClick={() => setFrozen((f) => !f)}
          >
            {frozen ? 'Unfreeze' : 'Freeze'}
          </button>
        </div>
        <p className="kdemo-left">
          <b>{money(left)}</b> left {key.period === 'day' ? 'today' : 'this week'}
        </p>
        <span className="kdemo-meter" aria-hidden="true">
          <span style={{ transform: `scaleX(${Math.min(1, spent / key.limit)})` }} />
        </span>
        <dl className="kdemo-rules">
          <div>
            <dt>Limit</dt>
            <dd>
              {money(key.limit)} a {key.period}
            </dd>
          </div>
          <div>
            <dt>Most at once</dt>
            <dd>{money(key.cap)}</dd>
          </div>
          <div>
            <dt>Asks you above</dt>
            <dd>{money(key.askAbove)}</dd>
          </div>
        </dl>
      </div>

      <div className="kdemo-buys">
        {key.buys.map((b) => (
          <button key={b.what} type="button" className="kdemo-buy" onClick={() => spend(b)}>
            <span>{b.what}</span>
            <b>{money(b.cents)}</b>
          </button>
        ))}
      </div>

      <ol className="kdemo-tape" aria-live="polite" aria-label="What happened">
        {lines.length === 0 ? (
          <li className="kdemo-blank">Spend with the key and the answer prints here.</li>
        ) : (
          lines.map((l) => (
            <li key={l.id} data-outcome={l.outcome}>
              <span className="kdemo-what">
                <strong>
                  {l.what} <span>{money(l.cents)}</span>
                </strong>
                <small>{l.why}</small>
              </span>
              {l.outcome === 'ask' ? (
                <button
                  type="button"
                  className="kdemo-approve"
                  onClick={() => approve(l)}
                  disabled={frozen}
                >
                  Approve
                </button>
              ) : (
                <span className="kdemo-chip">{l.outcome === 'paid' ? 'Paid' : 'Refused'}</span>
              )}
            </li>
          ))
        )}
      </ol>
    </div>
  )
}
