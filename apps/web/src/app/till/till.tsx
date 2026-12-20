'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Foil, PaidStamp, RechargeCard } from '@/components/card'
import { CopyValue } from '@/components/copy'
import { External } from '@/components/icons'
import { centsToAmount, Keypad, pressKey } from '@/components/keypad'
import { Qr } from '@/components/qr'
import { TopBar } from '@/components/topbar'
import { api, type Intent } from '@/lib/api'
import { clock, dollars, txUrl } from '@/lib/format'
import { useBusiness, useEvents } from '@/lib/session'
import './till.css'

export function Till() {
  const business = useBusiness()
  const [cents, setCents] = useState('')
  const [note, setNote] = useState('')
  const [sale, setSale] = useState<Intent | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attempt = useRef<string | null>(null)
  const amount = centsToAmount(cents)
  const zero = !cents

  const press = useCallback((k: string) => {
    setError(null)
    setCents((c) => pressKey(c, k))
  }, [])

  // A physical keyboard works on the till too.
  useEffect(() => {
    if (sale) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('back')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sale, press])

  async function charge() {
    if (zero || busy) return
    setBusy(true)
    setError(null)
    // One key per charge attempt: a double tap or a retry after a timeout makes one sale.
    attempt.current ??= crypto.randomUUID()
    try {
      const intent = await api<Intent>('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: { amount, ...(note.trim() ? { description: note.trim() } : {}) },
      })
      setSale(intent)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function nextSale() {
    attempt.current = null
    setSale(null)
    setCents('')
    setNote('')
  }

  const onEvent = useCallback((type: string, data: unknown) => {
    const i = data as Intent
    if (type === 'payment_intent.paid') setSale((s) => (s && s.id === i.id ? i : s))
  }, [])
  useEvents(onEvent, Boolean(business))

  // Belt and braces: if the event stream drops, look every few seconds.
  useEffect(() => {
    if (sale?.status !== 'requires_payment') return
    const t = setInterval(async () => {
      const fresh = await api<Intent>(`/v1/payment_intents/${sale.id}`).catch(() => null)
      if (fresh && fresh.status !== sale.status) setSale(fresh)
    }, 3000)
    return () => clearInterval(t)
  }, [sale])

  if (business === undefined)
    return (
      <div className="till on-card" aria-busy="true">
        <TopBar current="till" />
        <main className="till-main">
          <div className="rcard rcard-loading" />
        </main>
      </div>
    )

  if (!business)
    return (
      <div className="till on-card">
        <TopBar current="till" />
        <main className="till-empty">
          <h1>Set up your till</h1>
          <p>Make a business account with your passkey. It takes a minute and costs nothing.</p>
          <Link href="/start" className="btn btn-paper">
            Set up Swipe
          </Link>
        </main>
      </div>
    )

  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const link = sale ? `${origin}/pay/${sale.id}` : ''
  const paid = sale?.status === 'paid'

  return (
    <div className="till on-card">
      <TopBar current="till" business={business.name} />
      <main className="till-main" data-stage={sale ? 'sale' : 'entry'}>
        <section className="till-card" aria-label={sale ? 'Sale' : 'Amount'}>
          <RechargeCard
            issuer={business.name}
            amount={sale ? sale.amount : amount}
            asset="USDC"
            invoiceId={sale?.invoice_id ?? null}
            note={sale ? sale.description : note.trim() || null}
            void={sale?.status === 'expired' || sale?.status === 'cancelled'}
            labelledBy="till-amount"
          >
            {sale ? (
              <>
                <Foil
                  scraped={paid}
                  label={
                    sale.status === 'requires_payment' ? (
                      <>
                        Waiting for payment
                        <span className="till-exp">Link works until {clock(sale.expires_at)}</span>
                      </>
                    ) : (
                      `This sale ${sale.status === 'expired' ? 'expired' : 'was cancelled'}`
                    )
                  }
                >
                  <PaidStamp>
                    {sale.paid_via === 'transfer' ? 'From a Stellar wallet' : 'With Swipe'}
                    {sale.paid_at ? ` at ${clock(sale.paid_at)}` : ''}
                    {sale.paid_tx ? (
                      <>
                        {' · '}
                        <a href={txUrl(sale.paid_tx)} target="_blank" rel="noreferrer">
                          Proof <External size={14} />
                        </a>
                      </>
                    ) : null}
                  </PaidStamp>
                </Foil>
                {!paid ? (
                  <>
                    <Qr value={link} label={`QR code to pay $${dollars(sale.amount)}`} size={208} />
                    <p className="till-show">Show this to your customer, or send the link.</p>
                    <CopyValue
                      label="Payment link"
                      value={link}
                      display={`${link.replace(/^https?:\/\//, '').split('/pay/')[0]}/pay/…${sale.id.slice(-6)}`}
                    />
                  </>
                ) : null}
              </>
            ) : null}
          </RechargeCard>
        </section>

        {sale ? (
          <div className="till-actions">
            <button type="button" className="btn btn-paper btn-block" onClick={nextSale}>
              {paid ? 'Next sale' : 'New sale'}
            </button>
          </div>
        ) : (
          <section className="till-entry" aria-label="Enter amount">
            <label className="till-note">
              <span className="vh">What is it for? (optional)</span>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What is it for? (optional)"
                maxLength={120}
              />
            </label>
            <Keypad onKey={press} />
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              className="btn btn-paper btn-block till-charge"
              onClick={charge}
              disabled={zero || busy}
            >
              {busy ? 'Making the card…' : zero ? 'Type an amount' : `Charge $${dollars(amount)}`}
            </button>
          </section>
        )}
      </main>
    </div>
  )
}
