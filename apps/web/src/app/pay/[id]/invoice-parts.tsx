'use client'

import { Icon } from '@swipe/ui'
import { useId, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { api, type CreatedPayLink, type PublicInvoice, SwipeApiError } from '@/lib/api'
import { copyText } from '@/lib/copy-text'
import { clock, dollars, sign } from '@/lib/format'

const day = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

/** The bill behind the payment: number, who it's for, each line, and when it's due. */
export function InvoiceDetails({ invoice, asset }: { invoice: PublicInvoice; asset: string }) {
  const symbol = sign(asset)
  return (
    <details className="pay-invoice">
      <summary>
        <Icon name="invoice" size={20} />
        <span>
          Invoice <span className="mono">{invoice.number}</span> for {invoice.customer_name}
          <span className="pay-invoice-due">
            {invoice.status === 'overdue' ? 'Was due' : 'Due'} {day(invoice.due_date)}
          </span>
        </span>
      </summary>
      <ul className="pay-invoice-lines">
        {invoice.lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines are fixed once sent
          <li key={i}>
            <span>
              {l.description}
              {l.quantity > 1 ? ` × ${l.quantity}` : ''}
            </span>
            <span>
              {symbol}
              {dollars(l.amount)}
            </span>
          </li>
        ))}
      </ul>
      {invoice.memo ? <p className="pay-invoice-memo">{invoice.memo}</p> : null}
    </details>
  )
}

/**
 * Someone else pays: the person billed makes a link for whoever will pay for them (a relative
 * abroad, a company's finance desk). It opens this payment with their name on it, for a day or until the payment closes.
 */
export function AskSomeone({ id, until }: { id: string; until: string }) {
  const f = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<CreatedPayLink | null>(null)
  const [copied, setCopied] = useState(false)

  async function make(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      setLink(
        await api<CreatedPayLink>(`/v1/checkout/${id}/pay_links`, {
          method: 'POST',
          json: { from_name: name.trim(), ...(note.trim() ? { note: note.trim() } : {}) },
        }),
      )
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Could not make the link. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function share() {
    if (!link) return
    const text = note.trim() ? `${note.trim()}\n${link.url}` : link.url
    if (navigator.share)
      await navigator.share({ title: 'Can you pay this for me?', text }).catch(() => {})
    else if (await copyText(link.url)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }
  }

  if (link)
    return (
      <section className="pay-ask" aria-labelledby={`${f}-made`}>
        <h2 id={`${f}-made`}>Send this link to whoever pays</h2>
        <p className="hint">
          It opens this payment with your name on it until{' '}
          {new Date(link.expires_at).toLocaleString('en-GB', {
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}
          . When they pay, it's paid for you too.
        </p>
        <CopyValue label="Link" value={link.url} />
        <button type="button" className="btn btn-primary btn-block" onClick={share}>
          {copied ? 'Copied' : 'Share the link'}
        </button>
      </section>
    )

  if (!open)
    return (
      <button type="button" className="pay-ask-open" onClick={() => setOpen(true)}>
        <Icon name="user" size={20} />
        <span>Ask someone else to pay</span>
        <Icon name="chevron" size={16} />
      </button>
    )

  return (
    <form className="pay-ask" onSubmit={make} aria-labelledby={`${f}-title`}>
      <h2 id={`${f}-title`}>Ask someone else to pay</h2>
      <p className="hint">
        You get a link to send them. It works{' '}
        {Date.parse(until) - Date.now() > 86_400_000 ? 'for 24 hours' : `until ${clock(until)}`}.
      </p>
      <div className="field">
        <label htmlFor={`${f}-name`}>Your name</label>
        <input
          id={`${f}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          autoComplete="name"
          required
        />
      </div>
      <div className="field">
        <label htmlFor={`${f}-note`}>A note for them (optional)</label>
        <input
          id={`${f}-note`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="Could you cover this one?"
        />
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary btn-block" disabled={!name.trim() || busy}>
        {busy ? 'Making the link…' : 'Make the link'}
      </button>
    </form>
  )
}
