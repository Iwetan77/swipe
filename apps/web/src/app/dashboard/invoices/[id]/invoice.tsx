'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { Qr } from '@/components/qr'
import { ShareReceipt } from '@/components/receipt'
import { useShopBusiness } from '@/components/shell'
import { api, type ChainPayment, type Invoice, SwipeApiError } from '@/lib/api'
import { dollars, shortAddress, txUrl } from '@/lib/format'
import { useEvents } from '@/lib/session'
import { useKeepAsking } from '@/lib/until-loaded'
import { dueDate, INVOICE_STATUS, shortDate } from '../invoices'

const LINK_STATUS = { active: 'Live', expired: 'Expired', paid: 'Paid', closed: 'Closed' } as const

/** One invoice, laid out as the bill the customer sees, with what the business can do next. */
export function InvoicePage({ id }: { id: string }) {
  const business = useShopBusiness()
  const [inv, setInv] = useState<Invoice | null>(null)
  /** Money that came for it but didn't pay it: the wrong amount, or too late. */
  const [stray, setStray] = useState(false)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const found = await api<Invoice>(`/v1/invoices/${id}`)
      setInv(found)
      const { data } = await api<{ data: ChainPayment[] }>(
        `/v1/payment_intents/${found.payment_intent}/payments`,
      )
      setStray(data.some((p) => p.outcome !== 'settled'))
    } catch (err) {
      if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )
  useKeepAsking(load, inv === null && !missing)

  async function cancel() {
    if (!inv || busy) return
    setBusy(true)
    setError(null)
    try {
      setInv(await api<Invoice>(`/v1/invoices/${inv.id}/cancel`, { method: 'POST' }))
      void load()
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Could not cancel it. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (missing)
    return (
      <section className="empty">
        <h2>No such invoice</h2>
        <Link href="/dashboard/invoices" className="btn btn-primary">
          All invoices
        </Link>
      </section>
    )
  if (!inv) return <div className="list-loading" role="status" aria-label="Loading invoice" />

  const symbol = inv.asset === 'EURC' ? '€' : '$'
  const payable = inv.status === 'open' || inv.status === 'overdue'

  return (
    <div className="invdoc-page">
      <Link href="/dashboard/invoices" className="backlink">
        <Icon name="back" size={18} /> Invoices
      </Link>

      <article className="invdoc" aria-labelledby="invdoc-title">
        <header className="invdoc-top">
          <div>
            <p className="invdoc-number">
              {inv.number} · {business.name}
            </p>
            <h1 id="invdoc-title">
              {symbol}
              {dollars(inv.amount)} from {inv.customer.name}
            </h1>
          </div>
          <span className="chip invdoc-status" data-invoice={inv.status}>
            {INVOICE_STATUS[inv.status]}
          </span>
        </header>

        <dl className="invdoc-meta">
          <div>
            <dt>Bill to</dt>
            <dd>
              {inv.customer.name}
              {inv.customer.email ? (
                <>
                  <br />
                  <span className="hint">{inv.customer.email}</span>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Sent</dt>
            <dd>{shortDate(inv.created_at)}</dd>
          </div>
          <div>
            <dt>{inv.status === 'paid' ? 'Paid' : 'Due'}</dt>
            <dd>
              {inv.status === 'paid' && inv.paid_at ? shortDate(inv.paid_at) : dueDate(inv.due_at)}
            </dd>
          </div>
        </dl>

        <table className="invdoc-lines">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num qty">
                Qty
              </th>
              <th scope="col" className="num qty">
                Each
              </th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines are fixed once sent
              <tr key={i}>
                <td>
                  {l.description}
                  {l.quantity > 1 ? <span className="hint"> × {l.quantity}</span> : null}
                </td>
                <td className="num qty">{l.quantity}</td>
                <td className="num qty">
                  {symbol}
                  {dollars(l.unit_amount)}
                </td>
                <td className="num">
                  {symbol}
                  {dollars(l.amount)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td className="qty" />
              <td className="qty" />
              <td className="num">
                {symbol}
                {dollars(inv.amount)}
              </td>
            </tr>
          </tfoot>
        </table>

        {inv.memo ? <p className="invdoc-memo">{inv.memo}</p> : null}

        {inv.status === 'paid' ? (
          <p>
            Paid{inv.payer ? ` by ${shortAddress(inv.payer)}` : ''}.{' '}
            {inv.paid_tx ? (
              <a className="textlink" href={txUrl(inv.paid_tx)} target="_blank" rel="noreferrer">
                See it on the chain <Icon name="external" size={16} />
              </a>
            ) : null}
          </p>
        ) : null}
      </article>

      {inv.status === 'paid' ? (
        <ShareReceipt
          id={inv.payment_intent}
          to={business.name}
          className="btn btn-quiet btn-small invdoc-receipt"
        />
      ) : null}

      {stray ? (
        <section className="panel panel-warn" aria-label="Money to send back">
          <h2>Money arrived that didn’t pay this</h2>
          <p>
            It was the wrong amount, or came too late or twice. It is in your account.{' '}
            <Link className="textlink" href={`/dashboard/payments/${inv.payment_intent}`}>
              See it and send it back
            </Link>
          </p>
        </section>
      ) : null}

      {payable ? (
        <section className="panel" aria-labelledby="invdoc-send">
          <h2 id="invdoc-send">Send it</h2>
          <p className="hint">
            Anyone with this link can pay, by swipe or from any Stellar wallet. They can also pass
            it to someone who pays for them; that link lasts 24 hours.
          </p>
          <Qr value={inv.checkout_url} label="QR code of the invoice's payment link" size={168} />
          <CopyValue label="Payment link" value={inv.checkout_url} />
          <div className="invdoc-actions">
            <a
              className="btn btn-quiet btn-small"
              href={inv.checkout_url}
              target="_blank"
              rel="noreferrer"
            >
              Open the payment page <Icon name="external" size={18} />
            </a>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={cancel}
              disabled={busy}
            >
              {busy ? 'Cancelling…' : 'Cancel invoice'}
            </button>
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}

      {inv.pay_links?.length ? (
        <section className="invdoc-links" aria-labelledby="invdoc-links">
          <h2 id="invdoc-links">Someone else pays</h2>
          <ul className="rows">
            {inv.pay_links.map((l) => (
              <li key={l.id} className="row-item">
                <div className="row invdoc-link">
                  <span className="row-icon">
                    <Icon name="user" size={18} />
                  </span>
                  <span className="row-text">
                    <span className="row-title">{l.from_name} asked someone to pay</span>
                    <span className="row-sub">
                      {l.note ? `“${l.note}” · ` : ''}
                      {l.status === 'active'
                        ? `Open until ${new Date(l.expires_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                        : `Made ${shortDate(l.created_at)}`}
                    </span>
                  </span>
                  <span className="chip">{LINK_STATUS[l.status]}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
