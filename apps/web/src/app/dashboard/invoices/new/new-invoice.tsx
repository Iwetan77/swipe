'use client'

import { toBaseUnits } from '@swipe/sdk/money'
import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useMemo, useRef, useState } from 'react'
import { PageHead } from '@/components/shell'
import { api, type Invoice, SwipeApiError } from '@/lib/api'
import { units } from '@/lib/format'

type Line = { key: number; description: string; quantity: string; unit: string }

/** Two weeks from today, as YYYY-MM-DD: the usual terms. */
const inTwoWeeks = () => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
const today = () => new Date().toISOString().slice(0, 10)

/** The price of one line in base units, or null while it isn't a number yet. */
function lineUnits(l: Line): bigint | null {
  const q = Number(l.quantity)
  if (!Number.isInteger(q) || q < 1) return null
  try {
    const u = toBaseUnits(l.unit.trim() || '0')
    return u > 0n ? u * BigInt(q) : null
  } catch {
    return null
  }
}

export function NewInvoice() {
  const router = useRouter()
  const id = useId()
  const next = useRef(1)
  const [customer, setCustomer] = useState('')
  const [email, setEmail] = useState('')
  const [lines, setLines] = useState<Line[]>([{ key: 0, description: '', quantity: '1', unit: '' }])
  const [asset, setAsset] = useState<'USDC' | 'EURC'>('USDC')
  const [due, setDue] = useState(inTwoWeeks)
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One key per attempt: a double tap or a retry after a timeout makes one invoice, not two.
  const attempt = useRef(crypto.randomUUID())

  // The total of every line, or null while any line isn't a number yet.
  const total = useMemo(() => {
    let sum = 0n
    for (const l of lines) {
      const u = lineUnits(l)
      if (u === null) return null
      sum += u
    }
    return sum
  }, [lines])
  const ready =
    customer.trim() && total !== null && total > 0n && lines.every((l) => l.description.trim())

  const set = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const inv = await api<Invoice>('/v1/invoices', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: {
          customer: { name: customer.trim(), ...(email.trim() ? { email: email.trim() } : {}) },
          lines: lines.map((l) => ({
            description: l.description.trim(),
            quantity: Number(l.quantity),
            unit_amount: l.unit.trim(),
          })),
          asset,
          due_date: due,
          ...(memo.trim() ? { memo: memo.trim() } : {}),
        },
      })
      router.push(`/dashboard/invoices/${inv.id}`)
    } catch (err) {
      setError(
        err instanceof SwipeApiError ? err.message : 'Could not send the invoice. Try again.',
      )
      attempt.current = crypto.randomUUID()
      setBusy(false)
    }
  }

  return (
    <div className="invnew">
      <Link href="/dashboard/invoices" className="backlink">
        <Icon name="back" size={18} /> Invoices
      </Link>
      <PageHead
        title="New invoice"
        sub="Who it's for, what it's for, and when it's due. They pay by swipe or from any wallet."
      />
      <form className="invnew-form panel" onSubmit={submit}>
        <div className="invnew-two">
          <div className="field">
            <label htmlFor={`${id}-customer`}>Bill to</label>
            <input
              id={`${id}-customer`}
              value={customer}
              onChange={(e) => setCustomer(e.target.value)}
              placeholder="Kola Foods"
              maxLength={80}
              autoComplete="off"
              required
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-email`}>Their email (for your records)</label>
            <input
              id={`${id}-email`}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="accounts@kola.example"
              maxLength={200}
            />
          </div>
        </div>

        <fieldset className="invnew-lines">
          <legend>What it's for</legend>
          {lines.map((l, i) => (
            <div key={l.key} className="invnew-line">
              <div className="field">
                <label htmlFor={`${id}-d${l.key}`}>Item {i + 1}</label>
                <input
                  id={`${id}-d${l.key}`}
                  value={l.description}
                  onChange={(e) => set(l.key, { description: e.target.value })}
                  placeholder="Sourdough, wholesale"
                  maxLength={120}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-q${l.key}`}>Qty</label>
                <input
                  id={`${id}-q${l.key}`}
                  inputMode="numeric"
                  value={l.quantity}
                  onChange={(e) => set(l.key, { quantity: e.target.value.replace(/\D/g, '') })}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-u${l.key}`}>Price each</label>
                <input
                  id={`${id}-u${l.key}`}
                  inputMode="decimal"
                  value={l.unit}
                  onChange={(e) => set(l.key, { unit: e.target.value.replace(/[^\d.]/g, '') })}
                  placeholder="0.00"
                />
              </div>
              <button
                type="button"
                className="invnew-remove"
                aria-label={`Remove item ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
              >
                <Icon name="trash" size={18} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-quiet btn-small invnew-add"
            disabled={lines.length >= 50}
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: next.current++, description: '', quantity: '1', unit: '' },
              ])
            }
          >
            <Icon name="plus" size={18} /> Add an item
          </button>
        </fieldset>

        <div className="invnew-two">
          <fieldset className="field">
            <legend className="vh">Currency</legend>
            <span className="invnew-label" aria-hidden="true">
              Paid in
            </span>
            <div className="seg">
              {(['USDC', 'EURC'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={asset === a}
                  onClick={() => setAsset(a)}
                >
                  {a === 'USDC' ? 'Dollars (USDC)' : 'Euros (EURC)'}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label htmlFor={`${id}-due`}>Due</label>
            <input
              id={`${id}-due`}
              type="date"
              value={due}
              min={today()}
              onChange={(e) => setDue(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor={`${id}-memo`}>Note on the invoice (optional)</label>
          <textarea
            id={`${id}-memo`}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="Thanks for your business."
            maxLength={500}
          />
        </div>

        <div className="invnew-total" aria-live="polite">
          <span>Total</span>
          <strong>
            {asset === 'USDC' ? '$' : '€'}
            {total === null ? '—' : units(total)}
          </strong>
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={!ready || busy}>
          {busy ? 'Sending…' : 'Send invoice'}
        </button>
        <p className="hint">
          Payable until 30 days after it's due. Swipe doesn't email it yet: you get a link to send.
        </p>
      </form>
    </div>
  )
}
