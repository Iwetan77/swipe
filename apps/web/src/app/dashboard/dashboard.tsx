'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RechargeCard } from '@/components/card'
import { CopyValue } from '@/components/copy'
import { External, Plus } from '@/components/icons'
import { TopBar } from '@/components/topbar'
import { api, type Intent } from '@/lib/api'
import { accountUrl, clock, dollars, isTestnet, txUrl } from '@/lib/format'
import { useBusiness, useEvents } from '@/lib/session'
import './dashboard.css'

type Flag = 'wrong_amount' | 'wrong_token'

export function Dashboard() {
  const business = useBusiness()
  const [rows, setRows] = useState<Intent[] | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [flags, setFlags] = useState<Record<string, Flag>>({})

  const load = useCallback(async () => {
    const res = await api<{ data: Intent[] }>('/v1/payment_intents?limit=100').catch(() => null)
    if (res) setRows(res.data)
  }, [])

  useEffect(() => {
    if (business) void load()
  }, [business, load])

  const mark = useCallback((id: string) => {
    setFresh((f) => new Set(f).add(id))
    setTimeout(
      () =>
        setFresh((f) => {
          const n = new Set(f)
          n.delete(id)
          return n
        }),
      2400,
    )
  }, [])

  const onEvent = useCallback(
    (type: string, data: unknown) => {
      const i = data as Intent
      if (type === 'payment.wrong_amount' || type === 'payment.wrong_token') {
        setFlags((f) => ({
          ...f,
          [i.id]: type === 'payment.wrong_amount' ? 'wrong_amount' : 'wrong_token',
        }))
        mark(i.id)
        return
      }
      setRows((r) => {
        const list = r ?? []
        const at = list.findIndex((x) => x.id === i.id)
        if (at === -1) return [i, ...list]
        const next = list.slice()
        next[at] = i
        return next
      })
      mark(i.id)
    },
    [mark],
  )
  useEvents(onEvent, Boolean(business))

  const today = useMemo(() => {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const paid = (rows ?? []).filter(
      (r) => r.status === 'paid' && r.paid_at && new Date(r.paid_at) >= start,
    )
    // Exact sum in base units (7 decimals), shown in dollars.
    const units = paid.reduce((n, r) => n + BigInt(r.amount_units), 0n)
    const whole = units / 10_000_000n
    const frac = (units % 10_000_000n).toString().padStart(7, '0')
    return { count: paid.length, amount: `${whole}.${frac}` }
  }, [rows])

  if (business === undefined)
    return (
      <div className="dash" aria-busy="true">
        <TopBar current="dashboard" />
      </div>
    )
  if (!business)
    return (
      <div className="dash">
        <TopBar current="dashboard" />
        <main className="dash-empty-page">
          <h1>Sign in to see your payments</h1>
          <Link className="btn btn-primary" href="/start">
            Set up or sign in
          </Link>
        </main>
      </div>
    )

  return (
    <div className="dash">
      <TopBar current="dashboard" business={business.name} />
      <main className="dash-main">
        <aside className="dash-side" aria-label="Today">
          <div className="dash-stack">
            <RechargeCard
              issuer={`${business.name} · today`}
              amount={today.amount}
              asset="USDC"
              invoiceId={null}
              serialText={new Date().toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
              note={`${today.count} ${today.count === 1 ? 'payment' : 'payments'} received`}
              labelledBy="today-total"
            />
          </div>
          <section className="dash-account" aria-labelledby="acct">
            <h2 id="acct">Account</h2>
            <CopyValue label="Smart account" value={business.account} />
            <p className="dash-status">
              <span className={business.activated ? 'dot dot-on' : 'dot'} aria-hidden="true" />
              {business.activated
                ? 'Swipe can issue invoices for this account. It cannot move your money.'
                : 'Invoicing is not switched on yet.'}
            </p>
            <a
              className="dash-link"
              href={accountUrl(business.account)}
              target="_blank"
              rel="noreferrer"
            >
              Account on the network <External size={14} />
            </a>
          </section>
        </aside>

        <section className="dash-tape" aria-labelledby="tape-title">
          <header className="dash-tape-head">
            <h1 id="tape-title">Payments</h1>
            <span className="live" aria-hidden="true">
              <span className="live-dot" /> Live
            </span>
            <Link className="btn btn-primary dash-new" href="/till">
              <Plus size={18} /> New sale
            </Link>
          </header>

          {rows === null ? (
            <p className="hint">Loading payments…</p>
          ) : rows.length === 0 ? (
            <div className="dash-empty">
              <p>No payments yet.</p>
              <p className="hint">Open the till, type an amount and show the card to a customer.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="tape">
                <caption className="vh">Payments, newest first. Updates live.</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col" className="num">
                      Amount
                    </th>
                    <th scope="col" className="opt">
                      For
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="opt">
                      Paid with
                    </th>
                    <th scope="col">Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-fresh={fresh.has(r.id) || undefined} data-status={r.status}>
                      <td className="mono">{clock(r.paid_at ?? r.created_at)}</td>
                      <td className="num amount">${dollars(r.amount)}</td>
                      <td className="for opt">
                        {r.description ?? <span className="muted">Till sale</span>}
                      </td>
                      <td>
                        <Status status={r.status} flag={flags[r.id]} />
                      </td>
                      <td className="opt">
                        {r.paid_via === 'transfer' ? 'Stellar wallet' : r.paid_via ? 'Swipe' : ''}
                      </td>
                      <td>
                        {r.paid_tx ? (
                          <a
                            href={txUrl(r.paid_tx)}
                            target="_blank"
                            rel="noreferrer"
                            className="proof"
                          >
                            <span className="mono">{r.paid_tx.slice(0, 8)}</span>
                            <External size={14} />
                            <span className="vh">Transaction on the network</span>
                          </a>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {isTestnet ? <p className="hint dash-note">Testnet. Amounts are test dollars.</p> : null}
        </section>
      </main>
    </div>
  )
}

function Status({ status, flag }: { status: Intent['status']; flag?: Flag }) {
  if (flag && status !== 'paid')
    return (
      <span className="chip chip-warn">
        {flag === 'wrong_amount' ? 'Wrong amount sent' : 'Wrong currency sent'}
      </span>
    )
  const label = {
    paid: 'Paid',
    requires_payment: 'Waiting',
    expired: 'Expired',
    cancelled: 'Cancelled',
  }[status]
  return <span className={`chip chip-${status}`}>{label}</span>
}
