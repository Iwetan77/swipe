'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { Qr } from '@/components/qr'
import { useShopBusiness } from '@/components/shell'
import { api, type PaymentLink, SwipeApiError } from '@/lib/api'
import { dayAndTime, dollars, each, sign } from '@/lib/format'
import { useEvents } from '@/lib/session'
import { useKeepAsking } from '@/lib/until-loaded'
import { paidTimes } from '../links'
import { Subscribers } from './subscribers'

/** One payment link: share it, see who paid through it, turn it off. */
export function LinkPage({ id }: { id: string }) {
  const business = useShopBusiness()
  const [link, setLink] = useState<PaymentLink | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [canShare, setCanShare] = useState(false)

  const load = useCallback(async () => {
    try {
      setLink(await api<PaymentLink>(`/v1/links/${id}`))
    } catch (err) {
      if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
    }
  }, [id])
  useEffect(() => {
    setCanShare(typeof navigator.share === 'function')
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )
  useKeepAsking(load, link === null && !missing)

  async function turn(active: boolean) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await api(`/v1/links/${id}`, { method: 'PATCH', json: { active } })
      await load()
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'That didn’t work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (missing)
    return (
      <section className="empty">
        <h2>No such payment link</h2>
        <Link href="/dashboard/links" className="btn btn-primary">
          All payment links
        </Link>
      </section>
    )
  if (!link) return <div className="list-loading" role="status" aria-label="Loading payment link" />

  const s = sign(link.asset)
  return (
    <div className="invdoc-page">
      <Link href="/dashboard/links" className="backlink">
        <Icon name="back" size={18} /> Payment links
      </Link>

      <article className="invdoc linkdoc" aria-labelledby="linkdoc-title">
        <header className="invdoc-top">
          <div>
            <h1 id="linkdoc-title">{link.title}</h1>
            {link.note ? <p className="linkdoc-note">{link.note}</p> : null}
          </div>
          <span className="chip invdoc-status" data-invoice={link.active ? 'paid' : undefined}>
            {link.active ? 'On' : 'Off'}
          </span>
        </header>
        <dl className="invdoc-meta">
          <div>
            <dt>Price</dt>
            <dd>
              {link.amount
                ? `${s}${dollars(link.amount)}${link.every ? ` ${each(link.every)}` : ''}`
                : 'They choose'}
            </dd>
          </div>
          <div>
            <dt>Brought in</dt>
            <dd>
              {s}
              {dollars(link.paid_amount)}
            </dd>
          </div>
          <div>
            <dt>{link.every ? 'Payments' : 'Paid by'}</dt>
            <dd>
              {link.every
                ? link.paid_count
                : link.paid_count === 1
                  ? '1 customer'
                  : `${link.paid_count} customers`}
            </dd>
          </div>
        </dl>
      </article>

      {link.active ? (
        <section className="panel" aria-labelledby="linkdoc-share">
          <h2 id="linkdoc-share">Share it</h2>
          <p className="hint">
            Post it, send it, or print the code. It keeps working until you turn it off.
          </p>
          <Qr value={link.url} label="QR code of the payment link" size={168} />
          <CopyValue label="Payment link" value={link.url} />
          <div className="invdoc-actions">
            {canShare ? (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() =>
                  // Closing the phone's share sheet is not a mistake.
                  void navigator
                    .share({ title: `${link.title} · ${business.name}`, url: link.url })
                    .catch(() => {})
                }
              >
                Share
              </button>
            ) : null}
            <a className="btn btn-quiet btn-small" href={link.url} target="_blank" rel="noreferrer">
              See it as a customer <Icon name="external" size={18} />
            </a>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => void turn(false)}
              disabled={busy}
            >
              Turn it off
            </button>
          </div>
        </section>
      ) : (
        <section className="panel" aria-labelledby="linkdoc-off">
          <h2 id="linkdoc-off">This link is off</h2>
          <p className="hint">
            Anyone who opens it is told you’re not taking payments there.
            {link.every ? ' People who already pay regularly keep paying.' : ''}
          </p>
          <div className="invdoc-actions">
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => void turn(true)}
              disabled={busy}
            >
              Turn it on again
            </button>
          </div>
        </section>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {link.every ? <Subscribers link={link.id} /> : null}

      <section className="invdoc-links" aria-labelledby="linkdoc-paid">
        <h2 id="linkdoc-paid">{paidTimes(link.paid_count)}</h2>
        {link.payments?.length ? (
          <ul className="rows">
            {link.payments.map((p) => (
              <li key={p.id} className="row-item">
                <Link href={`/dashboard/payments/${p.id}`} className="row link-row">
                  <span className="row-icon">
                    <Icon name="check" size={18} />
                  </span>
                  <span className="row-text">
                    <span className="row-title">{p.payer_name ?? 'Someone'}</span>
                    <span className="row-sub">{dayAndTime(p.paid_at)}</span>
                  </span>
                  <span className="row-amount">
                    +{s}
                    {dollars(p.amount)}
                  </span>
                  <span className="row-go" aria-hidden="true">
                    <Icon name="chevron" size={16} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Payments show up here the moment they land.</p>
        )}
      </section>
    </div>
  )
}
