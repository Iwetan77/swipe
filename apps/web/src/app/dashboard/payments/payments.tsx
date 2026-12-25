'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PaymentRow } from '@/components/payment-row'
import { MoneyNav, PageHead } from '@/components/shell'
import { api, type Intent, type Refund, type Summary } from '@/lib/api'
import { dollars, sign, statusText, units } from '@/lib/format'
import { useEvents } from '@/lib/session'
import { useKeepAsking } from '@/lib/until-loaded'

const FILTERS: { label: string; status?: Intent['status'] }[] = [
  { label: 'All' },
  { label: 'Paid', status: 'paid' },
  { label: 'Waiting', status: 'requires_payment' },
  { label: 'Expired', status: 'expired' },
  { label: 'Cancelled', status: 'canceled' },
]

function dayOf(iso: string) {
  const d = new Date(iso)
  if (d.toDateString() === new Date().toDateString()) return 'Today'
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

function toCsv(rows: Intent[]) {
  const cell = (v: string | null) => `"${(v ?? '').replaceAll('"', '""')}"`
  const head = [
    'id',
    'created_at',
    'paid_at',
    'status',
    'amount',
    'asset',
    'refunded',
    'for',
    'transaction',
  ]
  return [
    head.join(','),
    ...rows.map((r) =>
      [
        r.id,
        r.created_at,
        r.paid_at,
        statusText[r.status],
        r.amount,
        r.asset,
        r.amount_refunded ?? '0',
        r.description,
        r.paid_tx,
      ]
        .map(cell)
        .join(','),
    ),
  ].join('\n')
}

/** Every charge, newest first, grouped by day. The filter lives in the URL, so it shares and reloads. */
export function Payments() {
  const status = useSearchParams().get('status') as Intent['status'] | null
  const [rows, setRows] = useState<Intent[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [asked, setAsked] = useState<Refund[]>([])

  const turn = useRef(0)

  const load = useCallback(async () => {
    const mine = ++turn.current
    const q = new URLSearchParams({ limit: '200' })
    if (status) q.set('status', status)
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    api<{ data: Refund[] }>('/v1/refunds?status=requested').then(
      (r) => setAsked(r.data),
      () => {},
    )
    const [list, s] = await Promise.all([
      api<{ data: Intent[] }>(`/v1/payment_intents?${q}`),
      api<Summary>(`/v1/summary?tz=${encodeURIComponent(tz)}`),
    ]).catch(() => [null, null] as const)
    // The filter changed while this was on its way.
    if (mine !== turn.current) return
    if (list) setRows(list.data)
    if (s) setSummary(s)
  }, [status])

  useEffect(() => {
    setRows(null)
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )
  useKeepAsking(load, rows === null)

  const groups = useMemo(() => {
    const out: { day: string; rows: Intent[]; paid: bigint }[] = []
    for (const row of rows ?? []) {
      const day = dayOf(row.created_at)
      let group = out.at(-1)
      if (!group || group.day !== day) {
        group = { day, rows: [], paid: 0n }
        out.push(group)
      }
      group.rows.push(row)
      if (row.status === 'paid' && row.asset === 'USDC') group.paid += BigInt(row.amount_units)
    }
    return out
  }, [rows])

  /** Every payment, not only the ones on the page. */
  async function everything(): Promise<Intent[]> {
    const all = new Map<string, Intent>()
    let before: string | undefined
    for (;;) {
      const q = new URLSearchParams({ limit: '200' })
      if (status) q.set('status', status)
      if (before) q.set('before', before)
      const { data } = await api<{ data: Intent[] }>(`/v1/payment_intents?${q}`)
      const known = all.size
      for (const row of data) all.set(row.id, row)
      before = data.at(-1)?.id
      if (data.length < 200 || all.size === known) return [...all.values()]
    }
  }

  const download = async () => {
    setSaving(true)
    setError(null)
    let all: Intent[]
    try {
      all = await everything()
    } catch {
      setError('We couldn’t get all your payments. Try again.')
      return
    } finally {
      setSaving(false)
    }
    const blob = new Blob([toCsv(all)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `swipe-payments-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="payments">
      <MoneyNav />
      <PageHead
        title="Payments"
        sub={
          summary
            ? `${summary.all_time.count} paid · $${units(summary.today.total_units)} today`
            : undefined
        }
      >
        <Link href="/charge" className="btn btn-primary">
          <Icon name="tap" size={20} /> New charge
        </Link>
      </PageHead>

      <div className="payments-bar">
        <nav className="seg" aria-label="Show">
          {FILTERS.map((f) => (
            <Link
              key={f.label}
              href={f.status ? `/dashboard/payments?status=${f.status}` : '/dashboard/payments'}
              aria-current={(f.status ?? null) === status ? 'page' : undefined}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={download}
          disabled={!rows?.length || saving}
        >
          <Icon name="download" size={18} /> {saving ? 'Getting them…' : 'Download CSV'}
        </button>
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {asked.length ? (
        <section className="refunds-asked" aria-labelledby="refunds-asked">
          <h2 id="refunds-asked">Refunds waiting for you</h2>
          <ul className="rows">
            {asked.map((r) => (
              <li key={r.id} className="row-item">
                <Link href={`/dashboard/payments/${r.payment_intent}`} className="row">
                  <span className="row-icon">
                    <Icon name="back" size={18} />
                  </span>
                  <span className="row-text">
                    <span className="row-title">{r.reason ?? 'Refund'}</span>
                    <span className="row-sub">Nothing is sent until you swipe</span>
                  </span>
                  <span className="row-amount">{`${sign(r.asset)}${dollars(r.amount)}`}</span>
                  <span className="row-go" aria-hidden="true">
                    <Icon name="chevron" size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {rows === null ? (
        <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <section className="empty">
          <h2>{status ? `Nothing ${statusText[status].toLowerCase()}` : 'No payments yet'}</h2>
          <p>Charges you start show up here, newest first.</p>
          <Link href="/charge" className="btn btn-primary">
            Start a charge
          </Link>
        </section>
      ) : (
        groups.map((g) => (
          <section key={g.day} className="day" aria-label={g.day}>
            <header className="day-head">
              <h2>{g.day}</h2>
              {g.paid > 0n ? <span>${units(g.paid)} paid</span> : null}
            </header>
            <ol className="rows">
              {g.rows.map((r) => (
                <PaymentRow key={r.id} intent={r} />
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  )
}
