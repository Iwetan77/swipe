'use client'

import { Icon } from '@swipe/ui'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { api, type ChainPayment, type Intent, type Recipient, type Refund } from '@/lib/api'
import { useAttempt } from '@/lib/attempt'
import { dollars, shortAddress, sign, txUrl } from '@/lib/format'
import { connectAccount, holdsAccount, sendRefund } from '@/lib/wallet'
import { AmountField, goodAmount } from './amount-field'
import { PayeeField, readAddress } from './payee-field'
import { words } from './send-money'
import { SwipeToPay } from './swipe'

const live = (r: Refund) => r.status !== 'canceled'
const inUnits = (amount: string) => {
  const [whole = '0', part = ''] = amount.split('.')
  return BigInt(`${whole}${part.padEnd(7, '0')}`)
}

/** What is still the business's out of a payment, once every refund asked for is taken off. */
export function leftToRefund(paid: string, refunds: Refund[], payment: string | null): bigint {
  const back = refunds.filter((r) => live(r) && r.payment === payment)
  return BigInt(paid) - back.reduce((sum, r) => sum + inUnits(r.amount), 0n)
}

/** To the cent, rounded down: what a person can type. */
const toCents = (left: bigint) => {
  const cents = left / 100_000n
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

function useAsk(onAsked: () => void) {
  const attempt = useAttempt()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function ask(body: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    try {
      await api<Refund>('/v1/refunds', {
        method: 'POST',
        json: body,
        headers: { 'idempotency-key': attempt.keyFor(body) },
      })
      attempt.done()
      onAsked()
    } catch (err) {
      setError(words(err))
    } finally {
      setBusy(false)
    }
  }
  return { ask, busy, error }
}

/** How much to give back, and why. Nothing moves yet: the swipe that follows sends it. */
export function RefundForm({
  intent,
  left,
  onAsked,
  onClose,
}: {
  intent: Intent
  left: bigint
  onAsked: () => void
  onClose: () => void
}) {
  const id = useId()
  const all = toCents(left)
  const [amount, setAmount] = useState(all)
  const [reason, setReason] = useState('')
  const { ask, busy, error } = useAsk(onAsked)
  const symbol = sign(intent.asset)
  const tooMuch = goodAmount(amount) && Number(amount) > Number(all)
  const ready = goodAmount(amount) && !tooMuch

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready) return
    void ask({
      payment_intent: intent.id,
      // All of it is all of it, down to the last fraction of a cent.
      ...(amount === all ? {} : { amount }),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    })
  }

  return (
    <form className="panel refund-form" aria-label="Refund this payment" onSubmit={submit}>
      <h2>Refund this payment</h2>
      <AmountField
        amount={amount}
        onAmount={setAmount}
        balance={all}
        busy={busy}
        symbol={symbol}
        short={`Only ${symbol}${dollars(all)} of this payment is left.`}
      />
      <div className="field">
        <label htmlFor={`${id}-why`}>What for? (optional)</label>
        <input
          id={`${id}-why`}
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          placeholder="One was missing"
          disabled={busy}
        />
      </div>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="refund-acts">
        <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
          {busy ? 'One moment…' : 'Continue'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          Not now
        </button>
      </div>
    </form>
  )
}

/** One refund that hasn't gone yet: where it goes, and the owner's swipe. */
export function RefundToSend({
  refund,
  account,
  intent,
  onChange,
}: {
  refund: Refund
  account: string
  intent: Intent
  onChange: () => void
}) {
  // Null: it can't go straight back. Undefined: not known yet.
  const [from, setFrom] = useState<string | null | undefined>(undefined)
  const [here, setHere] = useState(true)
  const [typed, setTyped] = useState('')
  const [who, setWho] = useState<Recipient | null>(null)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(refund.problem)
  const amount = `${sign(refund.asset)}${dollars(refund.amount)}`
  const sending = refund.status === 'sending'

  useEffect(() => setHere(holdsAccount(account)), [account])
  const look = useCallback(() => {
    api<Refund>(`/v1/refunds/${refund.id}`).then(
      (r) => setFrom(r.came_from ?? null),
      (err) => setError(words(err)),
    )
  }, [refund.id])
  useEffect(look, [look])

  async function send() {
    setError(null)
    setPhase('busy')
    setStep('Opening your account…')
    try {
      const wallet = await connectAccount(account)
      const to = from ? null : readAddress(typed)
      await sendRefund(wallet, { ...refund, came_from: from }, to, setStep)
      setPhase('done')
    } catch (err) {
      setPhase('idle')
      setError(words(err))
      look()
    }
    onChange()
  }

  async function stop() {
    setError(null)
    setPhase('busy')
    setStep('One moment…')
    try {
      await api(`/v1/refunds/${refund.id}/cancel`, { method: 'POST' })
    } catch (err) {
      setError(words(err))
    }
    setPhase('idle')
    onChange()
  }

  return (
    <section className="panel refund-send" aria-label={`Refund of ${amount}`}>
      <h2>{sending ? `${amount} is on its way back` : `Send ${amount} back`}</h2>
      {refund.reason ? <p className="refund-why">“{refund.reason}”</p> : null}
      {sending ? (
        <p>This takes a few seconds. You can leave this page.</p>
      ) : !here ? (
        <p>
          Only the owner’s passkey can send money back, and it isn’t on this device. Open this page
          on the one you set your shop up with.
        </p>
      ) : (
        <>
          {from ? (
            <p>
              It goes to the account that paid, <span className="mono">{shortAddress(from)}</span>.
            </p>
          ) : from === null ? (
            <PayeeField
              label="Where should it go?"
              value={typed}
              onValue={setTyped}
              account={account}
              onWho={setWho}
              busy={phase !== 'idle'}
            >
              <p className="refund-why">
                {intent.naira
                  ? 'They paid in naira, so dollars can’t go straight back.'
                  : intent.crypto
                    ? `They paid with ${intent.crypto.symbol}, so dollars can’t go straight back.`
                    : 'It can’t go straight back to where it came from.'}{' '}
                Ask your customer for their Swipe link.
              </p>
            </PayeeField>
          ) : null}
          <SwipeToPay
            label="Swipe to send it back"
            busyLabel={step}
            doneLabel="Sent back"
            verb="send it back"
            hint="Keep going"
            phase={phase}
            disabled={from === undefined || (from === null && !who)}
            onCommit={send}
          />
        </>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {sending ? null : (
        <button
          type="button"
          className="btn btn-ghost btn-small"
          onClick={stop}
          disabled={phase !== 'idle'}
        >
          Don’t refund this
        </button>
      )}
    </section>
  )
}

/** Money that didn't pay the charge it was sent for, and the way to return it. */
export function ExtraMoney({
  extra,
  what,
  why,
  refunds,
  intent,
  onChange,
}: {
  extra: ChainPayment
  /** "$4.00" */
  what: string
  why: string
  refunds: Refund[]
  intent: Intent
  onChange: () => void
}) {
  const { ask, busy, error } = useAsk(onChange)
  const left = leftToRefund(extra.amount_units, refunds, extra.event_id)
  const sent = refunds.filter((r) => r.payment === extra.event_id && r.status === 'refunded')
  return (
    <li className="refund">
      <strong>{what}</strong>
      <span>
        {why}
        {' · '}
        <Proof tx={extra.tx_hash} />
      </span>
      {sent.map((r) => (
        <span key={r.id} className="refund-sent">
          <Icon name="check" size={16} /> {sign(r.asset)}
          {dollars(r.amount)} sent back {r.tx ? <Proof tx={r.tx} /> : null}
        </span>
      ))}
      {left > 0n ? (
        <button
          type="button"
          className="btn btn-quiet btn-small"
          disabled={busy}
          onClick={() => ask({ payment_intent: intent.id, payment: extra.event_id })}
        >
          {busy ? 'One moment…' : 'Send it back'}
        </button>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}

export const Proof = ({ tx }: { tx: string }) => (
  <a className="textlink" href={txUrl(tx)} target="_blank" rel="noreferrer">
    Proof <Icon name="external" size={14} />
  </a>
)
