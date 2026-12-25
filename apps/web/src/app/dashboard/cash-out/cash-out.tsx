'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useId, useState } from 'react'
import { PageHead } from '@/components/shell'
import { api, type CashOut, type CashOutQuote, SwipeApiError } from '@/lib/api'
import { useAttempt } from '@/lib/attempt'
import { dollars, typedAmount } from '@/lib/format'
import { untilLoaded, useKeepAsking } from '@/lib/until-loaded'

const naira = (s: string) =>
  `₦${Number(s).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const STATE: Record<CashOut['state'], string> = {
  awaiting_deposit: 'Waiting for the USDC',
  processing: 'On its way',
  paid: 'In the bank',
  failed: 'Not paid',
}

const errText = (err: unknown, fallback: string) =>
  err instanceof SwipeApiError ? err.message : fallback

/** USDC to naira in a Nigerian bank account. */
type Provider = { name: string; live: boolean; available: boolean }

export function CashOutPage() {
  const id = useId()
  const [banks, setBanks] = useState<{ code: string; name: string }[]>([])
  const [provider, setProvider] = useState<Provider | null>(null)
  const [list, setList] = useState<CashOut[] | null>(null)
  const [amount, setAmount] = useState('')
  const [bank, setBank] = useState('')
  const [account, setAccount] = useState('')
  const [holder, setHolder] = useState<{ name: string } | { error: string } | null>(null)
  const [quote, setQuote] = useState<CashOutQuote | { error: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const attempt = useAttempt()

  const load = useCallback(async () => {
    const l = await api<{ data: CashOut[] }>('/v1/cash_outs').catch(() => null)
    if (l) setList(l.data)
  }, [])
  useEffect(() => {
    const stop = [
      untilLoaded(
        () => api<{ data: { code: string; name: string }[] }>('/v1/cash_outs/banks'),
        (b) => setBanks(b.data),
        () => {},
      ),
      untilLoaded(
        () => api<Provider>('/v1/cash_outs/provider'),
        setProvider,
        () => {},
      ),
    ]
    void load()
    return () => {
      for (const s of stop) s()
    }
  }, [load])
  const moving = list?.some((c) => c.state !== 'paid' && c.state !== 'failed')
  useKeepAsking(load, list === null || moving === true, 5000)

  // Name the account holder as soon as there's a bank and 10 digits.
  useEffect(() => {
    setHolder(null)
    if (!bank || !/^\d{10}$/.test(account)) return
    let gone = false
    api<{ account_name: string }>('/v1/cash_outs/resolve', {
      method: 'POST',
      json: { bank_code: bank, account_number: account },
    })
      .then((r) => !gone && setHolder({ name: r.account_name }))
      .catch((err) => !gone && setHolder({ error: errText(err, 'Could not find that account.') }))
    return () => {
      gone = true
    }
  }, [bank, account])

  // A fresh quote a moment after the amount stops changing.
  useEffect(() => {
    setQuote(null)
    if (!/^\d+(\.\d{1,7})?$/.test(amount) || Number(amount) <= 0) return
    let gone = false
    const t = setTimeout(() => {
      api<CashOutQuote>('/v1/cash_outs/quote', { method: 'POST', json: { amount } })
        .then((q) => !gone && setQuote(q))
        .catch((err) => !gone && setQuote({ error: errText(err, 'No quote right now.') }))
    }, 350)
    return () => {
      gone = true
      clearTimeout(t)
    }
  }, [amount])

  const ready = holder && 'name' in holder && quote && 'ngn' in quote && !busy

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    setError(null)
    const json = { amount, bank_code: bank, account_number: account }
    try {
      await api<CashOut>('/v1/cash_outs', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.keyFor(json) },
        json,
      })
      attempt.done()
      setAmount('')
      await load()
    } catch (err) {
      // No answer is not a no. The same key goes with the next try, so it can't start twice.
      setError(errText(err, 'We didn’t get an answer. Check the list below, or try again.'))
      void load()
    } finally {
      setBusy(false)
    }
  }

  if (provider?.available === false)
    return (
      <div className="cashout">
        <Link href="/dashboard/payouts" className="backlink">
          <Icon name="back" size={18} /> Payouts
        </Link>
        <PageHead title="Cash out" sub="Cashing out to a Nigerian bank is not available yet." />
      </div>
    )

  return (
    <div className="cashout">
      <Link href="/dashboard/payouts" className="backlink">
        <Icon name="back" size={18} /> Payouts
      </Link>
      <PageHead title="Cash out" sub="Turn USDC into naira in a Nigerian bank account." />

      <form className="cashout-form panel" onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${id}-amount`}>USDC to cash out</label>
          <div className="cashout-amount">
            <span aria-hidden="true">$</span>
            <input
              id={`${id}-amount`}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(typedAmount(e.target.value))}
              placeholder="0.00"
              autoComplete="off"
            />
          </div>
        </div>
        <div className="cashout-two">
          <div className="field">
            <label htmlFor={`${id}-bank`}>Bank</label>
            <select id={`${id}-bank`} value={bank} onChange={(e) => setBank(e.target.value)}>
              <option value="">Choose a bank</option>
              {banks.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-account`}>Account number</label>
            <input
              id={`${id}-account`}
              inputMode="numeric"
              value={account}
              maxLength={10}
              onChange={(e) => setAccount(e.target.value.replace(/\D/g, ''))}
              placeholder="10 digits"
              autoComplete="off"
              className="mono"
            />
          </div>
        </div>
        <p className="cashout-holder" aria-live="polite">
          {holder === null ? null : 'name' in holder ? (
            <>
              <Icon name="check" size={16} /> {holder.name}
            </>
          ) : (
            <span className="error">{holder.error}</span>
          )}
        </p>

        <div className="cashout-quote" aria-live="polite">
          <span>They get</span>
          <strong>{quote && 'ngn' in quote ? naira(quote.ngn) : '₦—'}</strong>
          {quote && 'ngn' in quote ? (
            <small>
              ₦{Number(quote.rate).toLocaleString('en-NG')} per dollar · fee {naira(quote.fee_ngn)}
            </small>
          ) : quote ? (
            <small className="error">{quote.error}</small>
          ) : null}
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={!ready}>
          {busy ? 'Starting…' : 'Cash out'}
        </button>
        {provider && !provider.live ? (
          <p className="hint cashout-sandbox">
            Preview: the rate is an example and no money moves yet.
          </p>
        ) : null}
      </form>

      <section className="cashout-list" aria-label="Recent cash-outs">
        <h2>Recent</h2>
        {list === null ? (
          <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
        ) : list.length === 0 ? (
          <p className="hint">Nothing cashed out yet.</p>
        ) : (
          <ol className="rows">
            {list.map((c) => (
              <li key={c.id} className="row-item">
                <div className="row cashout-row" data-state={c.state}>
                  <span className="row-icon">
                    <Icon name={c.state === 'paid' ? 'check' : 'payout'} size={18} />
                  </span>
                  <span className="row-text">
                    <span className="row-title">
                      {c.account_name} · {c.bank.name}
                    </span>
                    <span className="row-sub">
                      ${dollars(c.usdc)} · {STATE[c.state]}
                      {c.live ? '' : ' · preview'}
                    </span>
                  </span>
                  <span className="row-amount">{naira(c.ngn)}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
