'use client'

import { useCallback, useEffect, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { api, type NairaPayment, SwipeApiError } from '@/lib/api'
import { clock, dollars } from '@/lib/format'

/** The bank has the money, or had it: the customer must not pay this charge a second way. */
export const nairaSent = (n: NairaPayment | null) =>
  n !== null && ['received', 'review', 'settling', 'settled', 'returning'].includes(n.status)

/**
 * Pay with naira: a one-time bank account for this charge and an exact amount. The customer sends
 * it from their own bank app; the page follows it until the business has its dollars.
 */
export function PayNaira({
  id,
  payee,
  naira,
  onChange,
  onSettled,
}: {
  id: string
  payee: string
  naira: NairaPayment | null
  onChange: (n: NairaPayment) => void
  onSettled: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = naira?.id
  const over = naira ? ['settled', 'returning', 'failed', 'expired'].includes(naira.status) : true

  const look = useCallback(async () => {
    if (!ref) return
    // A missed look is only a late one: the next asks again.
    const n = await api<NairaPayment>(`/v1/naira/${ref}`).catch(() => null)
    if (!n) return
    onChange(n)
    if (n.status === 'settled') onSettled()
  }, [ref, onChange, onSettled])

  useEffect(() => {
    if (over) return
    const t = setInterval(look, 2500)
    return () => clearInterval(t)
  }, [over, look])

  async function ask(path: string) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      onChange(await api<NairaPayment>(path, { method: 'POST', json: {} }))
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const problem = error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null

  const lapsed =
    naira?.status === 'expired' ||
    naira?.status === 'failed' ||
    (naira?.status === 'waiting' && Date.now() > Date.parse(naira.expires_at))

  if (!naira || lapsed)
    return (
      <>
        <p className="pay-lead">
          {naira?.status === 'failed'
            ? 'That transfer didn’t go through. If money left your bank, it comes back to you.'
            : lapsed
              ? 'That account number has closed. If you haven’t sent anything, get a new one.'
              : `Send naira from any Nigerian bank app. ${payee} gets dollars.`}
        </p>
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => ask(`/v1/checkout/${id}/naira`)}
          disabled={busy}
        >
          {busy ? 'Opening an account…' : lapsed ? 'Get a new number' : 'Get an account number'}
        </button>
        {problem}
      </>
    )

  if (naira.status === 'returning')
    return (
      <p className="pay-naira-note" role="status">
        <strong>Your naira arrived after this charge closed.</strong> {payee} was not paid with it.
        It has to be sent back to you: keep your bank receipt.
      </p>
    )

  if (naira.status !== 'waiting')
    return (
      <div className="pay-naira-moving" role="status">
        <span className="dots" aria-hidden="true" />
        <span>
          <strong>
            {naira.status === 'review' ? 'Your bank transfer is being checked' : 'Naira received'}
          </strong>
          {naira.status === 'review'
            ? 'This usually clears within a day. Don’t send it again.'
            : `Paying ${payee} in dollars…`}
        </span>
      </div>
    )

  return (
    <div className="pay-naira">
      <p className="pay-naira-sum">
        <span>Send exactly</span>
        <strong>₦{dollars(naira.ngn)}</strong>
        <span>
          ₦{dollars(naira.rate)} to $1, with ₦{dollars(naira.fee_ngn)} bank charge
        </span>
      </p>
      <p className="pay-naira-bank">
        {naira.bank.name}
        <span>{naira.bank.account_name}</span>
      </p>
      <CopyValue label="Account number" value={naira.bank.account_number} />
      <CopyValue label="Amount" value={naira.ngn} display={`₦${dollars(naira.ngn)}`} />
      {naira.live ? (
        <p className="pay-naira-moving">
          <span className="dots" aria-hidden="true" />
          <span>Waiting for your transfer. This page turns to Paid by itself.</span>
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => ask(`/v1/naira/${naira.id}/simulate`)}
          disabled={busy}
        >
          {busy ? 'Sending…' : 'I’ve sent it'}
        </button>
      )}
      {problem}
      <p className="hint">
        {naira.live
          ? `This number takes one transfer of exactly this amount, until ${clock(naira.expires_at)}.`
          : 'Practice naira: no money leaves your bank, so there is nothing to send. Tap the button to carry on.'}
      </p>
    </div>
  )
}
