'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useRef, useState } from 'react'
import { goodAmount } from '@/components/amount-field'
import { PageHead } from '@/components/shell'
import { api, type Intent, type PaymentLink, SwipeApiError } from '@/lib/api'
import { sign, typedAmount } from '@/lib/format'
import '@/components/send-money.css'

export function NewLink() {
  const id = useId()
  const router = useRouter()
  const attempt = useRef(crypto.randomUUID())
  const [title, setTitle] = useState('')
  const [fixed, setFixed] = useState(true)
  const [amount, setAmount] = useState('')
  const [asset, setAsset] = useState<Intent['asset']>('USDC')
  const [note, setNote] = useState('')
  const [askName, setAskName] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = title.trim() && (!fixed || goodAmount(amount))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const link = await api<PaymentLink>('/v1/links', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: {
          title: title.trim(),
          asset,
          ask_name: askName,
          ...(fixed ? { amount } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      })
      router.push(`/dashboard/links/${link.id}`)
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Could not make the link. Try again.')
      attempt.current = crypto.randomUUID()
      setBusy(false)
    }
  }

  return (
    <div className="invnew">
      <Link href="/dashboard/links" className="backlink">
        <Icon name="back" size={18} /> Payment links
      </Link>
      <PageHead title="New payment link" sub="Make it once. Everyone who opens it can pay you." />
      <form className="invnew-form panel" onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${id}-t`}>What’s it for?</label>
          <input
            id={`${id}-t`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Logo design"
            maxLength={80}
            autoComplete="off"
            required
          />
        </div>

        <div className="invnew-two">
          <fieldset className="field">
            <legend className="vh">Price</legend>
            <span className="invnew-label" aria-hidden="true">
              Price
            </span>
            <div className="seg">
              <button type="button" aria-pressed={fixed} onClick={() => setFixed(true)}>
                Set price
              </button>
              <button type="button" aria-pressed={!fixed} onClick={() => setFixed(false)}>
                They choose
              </button>
            </div>
          </fieldset>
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
                  {a === 'USDC' ? 'Dollars' : 'Euros'}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        {fixed ? (
          <div className="sendm-amount">
            <label htmlFor={`${id}-a`}>How much?</label>
            <div className="sendm-amount-box">
              <span aria-hidden="true">{sign(asset)}</span>
              <input
                id={`${id}-a`}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(typedAmount(e.target.value))}
                placeholder="0"
                autoComplete="off"
              />
            </div>
          </div>
        ) : null}

        <div className="field">
          <label htmlFor={`${id}-n`}>Note for the customer (optional)</label>
          <textarea
            id={`${id}-n`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Three concepts, two rounds of changes."
            maxLength={300}
          />
        </div>

        <label className="linknew-ask">
          <input type="checkbox" checked={askName} onChange={(e) => setAskName(e.target.checked)} />
          <span>
            Ask for their name
            <small>So you can tell who paid.</small>
          </span>
        </label>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={!ready || busy}>
          {busy ? 'Making it…' : 'Make the link'}
        </button>
      </form>
    </div>
  )
}
