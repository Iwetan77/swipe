'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Foil, PaidStamp, RechargeCard } from '@/components/card'
import { CoinBurst } from '@/components/coin-burst'
import { CopyValue } from '@/components/copy'
import { Qr } from '@/components/qr'
import { SwipeMark } from '@/components/swipe-mark'
import { api, type Intent } from '@/lib/api'
import { clock, dollars, txUrl } from '@/lib/format'
import { useBusiness, useEvents } from '@/lib/session'
import './charge.css'

type Stage = 'amount' | 'waiting' | 'paid' | 'problem'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'] as const
type Key = (typeof KEYS)[number]

/** Keeps the typed amount valid as you type: at most one dot and two decimals. */
export function applyKey(current: string, key: Key): string {
  if (key === 'del') return current.slice(0, -1)
  if (key === '.') return current.includes('.') ? current : current === '' ? '0.' : `${current}.`
  const next = current + key
  const [, decimals] = next.split('.')
  if (decimals && decimals.length > 2) return current
  if (next.replace('.', '').length > 7) return current
  return next.startsWith('0') && !next.startsWith('0.') ? next.slice(1) : next
}

/** "1234.5" as typed -> "1,234.5": grouped, but keeps what the person has typed so far. */
function typed(t: string) {
  if (t === '') return '0'
  const [whole, decimals] = t.split('.')
  const grouped = Number(whole || '0').toLocaleString('en-US')
  return `${grouped}${decimals !== undefined ? `.${decimals}` : ''}`
}

/**
 * Charge: type the amount, show the card, and the foil scrapes off to PAID the moment the chain
 * confirms the payment. Works with a physical keyboard too.
 */
export function Charge() {
  const business = useBusiness()
  const [stage, setStage] = useState<Stage>('amount')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [intent, setIntent] = useState<Intent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const attempt = useRef<string | null>(null)
  const canCharge = Number(amount || '0') > 0

  const press = useCallback((key: Key) => {
    setError(null)
    // A new amount is a new charge attempt.
    attempt.current = null
    setAmount((v) => applyKey(v, key))
  }, [])

  const start = useCallback(async () => {
    if (!canCharge || busy) return
    setError(null)
    setBusy(true)
    // One key per charge attempt: a double tap or a retry after a timeout makes one charge.
    attempt.current ??= crypto.randomUUID()
    try {
      const created = await api<Intent>('/v1/payment_intents', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: {
          amount: Number(amount).toFixed(2),
          ...(note.trim() ? { description: note.trim() } : {}),
        },
      })
      setIntent(created)
      setStage('waiting')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }, [amount, note, canCharge, busy])

  // Type on a real keyboard: digits, dot, Backspace, Enter to charge.
  useEffect(() => {
    if (stage !== 'amount') return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (/^[0-9.]$/.test(e.key)) press(e.key as Key)
      else if (e.key === 'Backspace') press('del')
      else if (e.key === 'Enter') void start()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stage, press, start])

  // The charge on screen. Updates for any other (one just cancelled, say) are late news: ignore them.
  const onScreen = useRef<string | null>(null)
  useEffect(() => {
    onScreen.current = intent?.id ?? null
  }, [intent?.id])

  const follow = useCallback((latest: Intent) => {
    if (onScreen.current !== latest.id) return
    setIntent(latest)
    if (latest.status === 'paid') setStage('paid')
    else if (latest.status === 'expired' || latest.status === 'canceled') setStage('problem')
  }, [])

  useEvents(
    useCallback(
      (_type: string, data: unknown) => {
        const i = data as Intent
        if (i.id === intent?.id) follow(i)
      },
      [intent?.id, follow],
    ),
    stage === 'waiting',
  )

  // If the event stream drops, ask every couple of seconds: a dropped poll is not a failed payment.
  useEffect(() => {
    if (stage !== 'waiting' || !intent) return
    const t = setInterval(async () => {
      const latest = await api<Intent>(`/v1/payment_intents/${intent.id}`).catch(() => null)
      if (latest) follow(latest)
    }, 2000)
    return () => clearInterval(t)
  }, [stage, intent, follow])

  async function cancel() {
    if (!intent) return
    setBusy(true)
    try {
      // Close it on the chain too, so the card on screen can't be paid afterwards. Then back to
      // the keypad: the business cancelled it, so it isn't news to show them.
      await api<Intent>(`/v1/payment_intents/${intent.id}/cancel`, { method: 'POST' })
      reset()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function reset() {
    onScreen.current = null
    attempt.current = null
    setAmount('')
    setNote('')
    setIntent(null)
    setError(null)
    setStage('amount')
  }

  const top = (
    <header className="charge-top">
      <Link href="/dashboard" className="charge-brand" aria-label="Back to today">
        <SwipeMark />
        <span>Charge</span>
      </Link>
      <Link href="/dashboard" className="charge-home">
        Home
      </Link>
      <Link href="/dashboard" className="charge-close" aria-label="Close and go to today">
        <Icon name="close" size={22} />
      </Link>
    </header>
  )

  if (business === undefined)
    return (
      <div className="charge on-card" aria-busy="true">
        {top}
        <main className="charge-main">
          <div className="rcard rcard-loading" />
        </main>
      </div>
    )

  if (!business)
    return (
      <div className="charge on-card">
        {top}
        <main className="charge-main charge-empty">
          <h1>Set up Swipe to take payments</h1>
          <p>Make a business account with your passkey. It takes a minute and costs nothing.</p>
          <Link href="/start" className="btn btn-paper">
            Set up Swipe
          </Link>
        </main>
      </div>
    )

  const link = intent ? intent.checkout_url : ''

  if ((stage === 'waiting' || stage === 'paid') && intent) {
    const paid = stage === 'paid'
    return (
      <div className="charge on-card">
        {top}
        <CoinBurst paid={paid} from=".charge .foil-wrap" />
        <main className="charge-main" data-stage={stage}>
          <RechargeCard
            issuer={business.name}
            amount={intent.amount}
            asset={intent.asset}
            invoiceId={intent.invoice_id}
            note={intent.description}
            labelledBy="charge-amount"
          >
            <Foil
              scraped={paid}
              label={
                <>
                  Waiting for payment
                  <span className="foil-sub">Link works until {clock(intent.expires_at)}</span>
                </>
              }
            >
              <PaidStamp>
                {intent.paid_via === 'transfer' ? 'From a Stellar wallet' : 'With Swipe'}
                {intent.paid_at ? ` at ${clock(intent.paid_at)}` : ''}
                {intent.paid_tx ? (
                  <>
                    {' · '}
                    <a href={txUrl(intent.paid_tx)} target="_blank" rel="noreferrer">
                      Proof <Icon name="external" size={14} />
                    </a>
                  </>
                ) : null}
              </PaidStamp>
            </Foil>
            {paid ? null : (
              <>
                <Qr value={link} label={`QR code to pay $${dollars(intent.amount)}`} size={216} />
                <p className="charge-show">Show this to your customer, or send the link.</p>
                <CopyValue
                  label="Payment link"
                  value={link}
                  display={`${link.replace(/^https?:\/\//, '').split('/pay/')[0]}/pay/…${intent.id.slice(-6)}`}
                />
              </>
            )}
          </RechargeCard>

          <div className="charge-actions" aria-live="polite">
            {paid ? (
              <>
                <p className="charge-said">
                  <strong>Paid.</strong> ${dollars(intent.amount)}
                  {intent.description ? ` for ${intent.description}` : ''} is in your account.
                </p>
                <button type="button" className="btn btn-paper btn-block" onClick={reset}>
                  <Icon name="tap" size={20} /> Next charge
                </button>
                <Link className="textlink" href={`/dashboard/payments/${intent.id}`}>
                  See this payment
                </Link>
              </>
            ) : (
              <>
                <button type="button" className="charge-cancel" onClick={cancel} disabled={busy}>
                  {busy ? 'Cancelling…' : 'Cancel this charge'}
                </button>
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </main>
      </div>
    )
  }

  if (stage === 'problem')
    return (
      <div className="charge on-card">
        {top}
        <main className="charge-main charge-empty" role="alert">
          <h1>
            {intent?.status === 'canceled' ? 'This charge was cancelled' : 'This charge expired'}
          </h1>
          <p>
            It wasn’t paid. If your customer says they sent the money,{' '}
            {intent ? (
              <Link className="textlink" href={`/dashboard/payments/${intent.id}`}>
                check this payment
              </Link>
            ) : (
              'check your payments'
            )}
            .
          </p>
          <button type="button" className="btn btn-paper" onClick={reset}>
            <Icon name="refresh" size={20} /> Start again
          </button>
        </main>
      </div>
    )

  return (
    <div className="charge on-card">
      {top}
      <main className="charge-main" data-stage="amount">
        <section className="charge-amount" aria-label="Amount">
          <RechargeCard
            issuer={business.name}
            amount={amount || '0'}
            asset="USDC"
            invoiceId={null}
            note={note.trim() || null}
            labelledBy="charge-amount"
            denom={<span data-empty={amount === '' || undefined}>{typed(amount)}</span>}
          />
          <input
            className="charge-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What’s it for? (optional)"
            maxLength={60}
            aria-label="What it’s for"
          />
        </section>

        <div className="charge-pad">
          <div className="keypad">
            {KEYS.map((key) => (
              <button
                key={key}
                type="button"
                className="key"
                onClick={() => press(key)}
                aria-label={key === 'del' ? 'Delete' : key === '.' ? 'Point' : key}
              >
                {key === 'del' ? <Icon name="del" size={26} /> : key}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-paper btn-block btn-tall"
            disabled={!canCharge || busy}
            onClick={start}
          >
            <Icon name="tap" size={22} />
            {busy ? 'Starting…' : canCharge ? `Charge $${dollars(amount)}` : 'Type an amount'}
          </button>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  )
}
