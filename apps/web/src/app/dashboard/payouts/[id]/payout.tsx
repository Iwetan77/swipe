'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { useShopBusiness } from '@/components/shell'
import { SwipeToPay } from '@/components/swipe'
import { api, type Payout, type PreparedCall, SwipeApiError } from '@/lib/api'
import { dollars, shortAddress, txUrl } from '@/lib/format'
import { signAndSend } from '@/lib/wallet'
import { problemText, useOwnerWallet } from '../../keys/owner'
import { payoutName, symbol } from '../payouts'

const RESULT = { paid: 'Paid', failed: 'Not paid' } as const

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })

/** One payout: every line, and the one swipe that pays them all. */
export function PayoutPage({ id }: { id: string }) {
  const business = useShopBusiness()
  const wallet = useOwnerWallet(business.account)
  const [p, setP] = useState<Payout | null | undefined>(undefined)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setP(await api<Payout>(`/v1/payouts/${id}`))
    } catch (err) {
      if (err instanceof SwipeApiError && err.status === 404) setP(null)
    }
  }, [id])
  useEffect(() => {
    void load()
  }, [load])

  // Sent but not read back yet: ask again until every line has its result.
  const waiting = p?.status === 'sent'
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void load(), 2500)
    return () => clearInterval(t)
  }, [waiting, load])

  const send = async () => {
    if (!wallet || !p) return
    setPhase('busy')
    setProblem(null)
    try {
      const call = await api<PreparedCall>(`/v1/payouts/${p.id}/prepare`, { method: 'POST' })
      const tx = await signAndSend(wallet, call)
      setP(await api<Payout>(`/v1/payouts/${p.id}/sent`, { method: 'POST', json: { tx } }))
      setPhase('done')
    } catch (err) {
      setPhase('idle')
      setProblem(problemText(err))
    }
  }

  if (p === undefined)
    return <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
  if (p === null)
    return (
      <section className="empty">
        <h2>No such payout</h2>
        <Link href="/dashboard/payouts" className="btn btn-primary">
          All payouts
        </Link>
      </section>
    )

  const sign = symbol(p.asset)
  const status =
    p.status === 'draft'
      ? 'Not sent'
      : p.status === 'sent'
        ? 'Sending'
        : p.failed_count
          ? 'Partly paid'
          : 'Paid'

  return (
    <div className="podoc-page">
      <Link href="/dashboard/payouts" className="backlink">
        <Icon name="back" size={18} /> Payouts
      </Link>

      <article className="podoc">
        <header className="podoc-top">
          <div>
            <span className="podoc-number">Payout {p.batch}</span>
            <h1>{payoutName(p)}</h1>
          </div>
          <span
            className="chip podoc-status"
            data-payout={p.status === 'settled' && p.failed_count ? 'partial' : p.status}
          >
            {status}
          </span>
        </header>

        <dl className="podoc-meta">
          <div>
            <dt>{p.status === 'settled' ? 'Paid out' : 'Total'}</dt>
            <dd className="podoc-big">
              {sign}
              {dollars(p.status === 'settled' ? p.paid_amount : p.amount)}
            </dd>
          </div>
          <div>
            <dt>People</dt>
            <dd>
              {p.status === 'settled' ? `${p.paid_count} of ${p.line_count} paid` : p.line_count}
            </dd>
          </div>
          <div>
            <dt>{p.sent_at ? 'Sent' : 'Made'}</dt>
            <dd>{when(p.sent_at ?? p.created_at)}</dd>
          </div>
        </dl>

        <table className="podoc-lines">
          <thead>
            <tr>
              <th scope="col">Who</th>
              <th scope="col" className="num">
                Amount
              </th>
              <th scope="col" className="num">
                <span className="vh">Result</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.index} data-result={l.result ?? 'pending'}>
                <td>
                  <span className="podoc-who">{l.label || shortAddress(l.to)}</span>
                  {l.label ? <span className="podoc-addr mono">{shortAddress(l.to)}</span> : null}
                </td>
                <td className="num">
                  {sign}
                  {dollars(l.amount)}
                </td>
                <td className="num">
                  {l.result ? (
                    <span className="chip podoc-result" data-result={l.result}>
                      {l.result === 'paid' ? <Icon name="check" size={14} /> : null}
                      {RESULT[l.result]}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {p.status === 'settled' && p.failed_count ? (
          <p className="podoc-note">
            {p.failed_count === 1 ? 'One line was' : `${p.failed_count} lines were`} not paid, and
            the {sign}
            {dollars(p.failed_amount)} stayed in your account. Usually the address can't hold{' '}
            {p.asset} yet: ask them to add it in their wallet, then pay them again.
          </p>
        ) : null}
        {p.tx ? (
          <a className="textlink" href={txUrl(p.tx)} target="_blank" rel="noreferrer">
            See it on the chain <Icon name="external" size={14} />
          </a>
        ) : null}
      </article>

      {p.status === 'draft' ? (
        <section className="podoc-send" aria-label="Send this payout">
          <div>
            <h2>
              Pay {p.line_count === 1 ? '1 person' : `${p.line_count} people`} {sign}
              {dollars(p.amount)}
            </h2>
            <p>
              One passkey signature pays every line from your account, in one transaction. Swipe
              pays the network fee.
            </p>
          </div>
          {wallet === null ? (
            <p className="podoc-quiet">Use the device that holds your passkey.</p>
          ) : (
            <SwipeToPay
              label={`Pay ${p.line_count === 1 ? '1 person' : `${p.line_count} people`}`}
              hint="Let go to pay everyone"
              verb="pay everyone on this list"
              busyLabel="Paying on the chain…"
              doneLabel="Sent"
              phase={phase}
              disabled={!wallet}
              onCommit={send}
            />
          )}
          {problem ? (
            <p className="error" role="alert">
              {problem}
            </p>
          ) : null}
        </section>
      ) : null}
      {waiting ? (
        <p className="podoc-wait" role="status">
          Sent. Reading each line's result from the chain…
        </p>
      ) : null}
    </div>
  )
}
