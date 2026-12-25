'use client'

import { useCallback, useEffect, useState } from 'react'
import { CoinLogo } from '@/components/coin-logo'
import { CoinPicker } from '@/components/coin-picker'
import { SendCoin } from '@/components/send-coin'
import { api, type Coin, type Coins, type CryptoPayment, SwipeApiError } from '@/lib/api'
import { clock, grouped } from '@/lib/format'

/** The coins are on their way, or were: the customer must not pay this charge a second way. */
export const cryptoSent = (p: CryptoPayment | null) =>
  p !== null && ['arriving', 'settling', 'settled', 'returning'].includes(p.status)

/** People leave to send the coins and come back, so the payment they started is kept. */
const key = (id: string) => `swipe.crypto.${id}`
export const startedCrypto = {
  get: (id: string) => {
    try {
      return localStorage.getItem(key(id))
    } catch {
      return null
    }
  },
  set: (id: string, payment: string | null) => {
    try {
      if (payment) localStorage.setItem(key(id), payment)
      else localStorage.removeItem(key(id))
    } catch {}
  },
}

/** "about a minute", "about 12 minutes". */
const usually = (seconds: number) => {
  const m = Math.max(1, Math.round(seconds / 60))
  return m === 1 ? 'about a minute' : `about ${m} minutes`
}

/**
 * Pay with any coin: pick it, send the exact amount to a one-time address, and the business gets
 * its dollars. No account and nothing to top up.
 */
export function PayCrypto({
  id,
  payee,
  amount,
  crypto: p,
  onChange,
  onSettled,
}: {
  id: string
  payee: string
  /** The charge in dollars, as "12.50". */
  amount: string
  crypto: CryptoPayment | null
  onChange: (p: CryptoPayment | null) => void
  onSettled: () => void
}) {
  const [coins, setCoins] = useState<Coin[] | null>(null)
  const [coin, setCoin] = useState<Coin | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = p?.id
  const over = p ? ['settled', 'returning', 'refunded', 'expired'].includes(p.status) : true

  useEffect(() => {
    api<Coins>('/v1/topups/coins').then(
      (c) => setCoins(c.data),
      () => setError('The list of coins did not load. Check your connection and reload.'),
    )
  }, [])

  const look = useCallback(async () => {
    if (!ref) return
    // A missed look is only a late one: the next asks again.
    const now = await api<CryptoPayment>(`/v1/crypto/${ref}`).catch(() => null)
    if (!now) return
    onChange(now)
    if (now.status === 'settled') onSettled()
  }, [ref, onChange, onSettled])

  useEffect(() => {
    if (over) return
    const t = setInterval(look, 2500)
    return () => clearInterval(t)
  }, [over, look])

  async function ask(path: string, json: object) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const now = await api<CryptoPayment>(path, { method: 'POST', json })
      startedCrypto.set(id, now.id)
      onChange(now)
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  function another() {
    startedCrypto.set(id, null)
    setError(null)
    onChange(null)
  }

  const problem = error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null

  const lapsed =
    p?.status === 'expired' || (p?.status === 'waiting' && Date.now() > Date.parse(p.expires_at))

  if (!p || lapsed || p.status === 'refunded')
    return (
      <div className="addm">
        <p className="pay-lead">
          {p?.status === 'refunded'
            ? `That didn’t go through, and ${payee} was not paid. If your coins left, write to Swipe with this reference: ${p.id}`
            : lapsed
              ? 'That address has closed. If you haven’t sent anything, pick a coin again.'
              : `Pay with the coin you have. ${payee} gets $${amount}.`}
        </p>
        {coins ? <CoinPicker coins={coins} coin={coin} onPick={setCoin} /> : null}
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={busy || !coin}
          onClick={() => coin && ask(`/v1/checkout/${id}/crypto`, { coin: coin.id })}
        >
          {busy ? 'One moment…' : coin ? `Pay with ${coin.symbol}` : 'Pick a coin'}
        </button>
        {problem}
      </div>
    )

  if (p.status === 'returning')
    return (
      <p className="pay-naira-note" role="status">
        <strong>Your {p.coin.symbol} arrived, but it couldn’t pay this charge.</strong> {payee} was
        not paid with it, and it has to be sent back to you. Write to Swipe with this reference:{' '}
        <span className="mono">{p.id}</span>
      </p>
    )

  if (p.status !== 'waiting')
    return (
      <div className="pay-naira-moving" role="status">
        <span className="dots" aria-hidden="true" />
        <span>
          <strong>{p.coin.symbol} received</strong>
          Paying {payee} ${amount}…
        </span>
      </div>
    )

  return (
    <div className="addm">
      <p className="addm-sum">
        <span>Send exactly</span>
        <strong>
          <CoinLogo logo={p.coin.logo} network={p.coin.network} symbol={p.coin.symbol} size={36} />
          {grouped(p.send)} {p.coin.symbol}
        </strong>
        <span>
          to pay {payee} ${amount}
        </span>
      </p>
      <SendCoin coin={p.coin} address={p.address} memo={p.memo} send={p.send} />
      {p.live ? (
        <p className="pay-naira-moving">
          <span className="dots" aria-hidden="true" />
          <span>
            Waiting for your {p.coin.symbol}. It takes {usually(p.seconds)}, and this page turns to
            Paid by itself.
          </span>
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => ask(`/v1/crypto/${p.id}/simulate`, {})}
          disabled={busy}
        >
          {busy ? 'Checking…' : 'I’ve sent it'}
        </button>
      )}
      {problem}
      <button type="button" className="pay-back" onClick={another}>
        Pick another coin
      </button>
      <p className="hint">
        Send it before {clock(p.expires_at)}. If your exchange takes a fee, add it on top.
      </p>
    </div>
  )
}
