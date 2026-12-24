'use client'

import { Icon } from '@swipe/ui'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { api, type Coin, type Coins, SwipeApiError, type Topup } from '@/lib/api'
import { clock, dollars, grouped, isTestnet } from '@/lib/format'
import { CoinLogo } from './coin-logo'
import { CopyValue } from './copy'
import { Check } from './icons'
import { Qr } from './qr'
import './add-money.css'

type Way = 'crypto' | 'naira' | 'stellar'
const QUICK = ['5', '10', '20', '50']
const SHOWN = 8

/** People leave to send the money and come back, so the one they started is kept. */
const openKey = (account: string) => `swipe.topup.${account}`
const remember = {
  get: (account: string) => {
    try {
      return localStorage.getItem(openKey(account))
    } catch {
      return null
    }
  },
  set: (account: string, id: string | null) => {
    try {
      if (id) localStorage.setItem(openKey(account), id)
      else localStorage.removeItem(openKey(account))
    } catch {}
  },
}

const over = (t: Topup) => ['credited', 'refunded', 'expired'].includes(t.status)

/** "10", "9.5" and "9.50" are amounts; "" and "9.123" are not. */
const good = (amount: string) => /^\d{1,4}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0

/**
 * Add money to a Swipe account, from any crypto, by naira bank transfer, or straight from a Stellar
 * wallet. The page follows the money until it is in the account.
 */
export function AddMoney({
  account,
  suggest = '10',
  naira = true,
  onAdded,
}: {
  account: string
  /** The amount to start with, e.g. what a payment is short of. */
  suggest?: string
  /** Off where the page around it already offers naira. */
  naira?: boolean
  onAdded?: (amount: string) => void
}) {
  const id = useId()
  const [coins, setCoins] = useState<Coins | null>(null)
  const [way, setWay] = useState<Way>('crypto')
  const [amount, setAmount] = useState(suggest)
  const [coin, setCoin] = useState<Coin | null>(null)
  const [search, setSearch] = useState('')
  const [topup, setTopup] = useState<Topup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<Coins>('/v1/topups/coins').then(
      (c) => {
        setCoins(c)
        if (!c.data.length) setWay(c.naira && naira ? 'naira' : 'stellar')
      },
      () => setError('The list of coins did not load. Check your connection and reload.'),
    )
    const open = remember.get(account)
    if (open)
      api<Topup>(`/v1/topups/${open}`).then(
        (t) => (over(t) ? remember.set(account, null) : setTopup(t)),
        () => remember.set(account, null),
      )
  }, [account, naira])

  const found = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const all = coins?.data ?? []
    if (!words.length) return all.slice(0, SHOWN)
    return all
      .filter((c) => words.every((w) => `${c.symbol} ${c.chain}`.toLowerCase().includes(w)))
      .slice(0, 24)
  }, [coins, search])

  const ref = topup?.id
  const done = topup ? over(topup) : true
  const look = useCallback(async () => {
    if (!ref) return
    // A missed look is only a late one: the next asks again.
    const t = await api<Topup>(`/v1/topups/${ref}`).catch(() => null)
    if (!t) return
    setTopup(t)
    if (over(t)) remember.set(account, null)
    if (t.status === 'credited') onAdded?.(t.amount)
  }, [ref, account, onAdded])
  useEffect(() => {
    if (done) return
    const timer = setInterval(look, 2500)
    return () => clearInterval(timer)
  }, [done, look])

  async function ask(path: string, json: object) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const t = await api<Topup>(path, { method: 'POST', json })
      setTopup(t)
      if (!over(t)) remember.set(account, t.id)
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  function again() {
    remember.set(account, null)
    setTopup(null)
    setError(null)
  }

  const problem = error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null

  if (topup)
    return (
      <div className="addm">
        <Following
          topup={topup}
          busy={busy}
          onSent={() => ask(`/v1/topups/${topup.id}/simulate`, {})}
        />
        {problem}
        {over(topup) || topup.status === 'waiting' ? (
          <button type="button" className="btn btn-quiet btn-block" onClick={again}>
            {topup.status === 'credited' ? 'Add more' : 'Choose another way'}
          </button>
        ) : null}
      </div>
    )

  const ways: [Way, string][] = [
    ...(coins?.data.length ? ([['crypto', 'Any crypto']] as [Way, string][]) : []),
    ...(coins?.naira && naira ? ([['naira', 'Naira']] as [Way, string][]) : []),
    ['stellar', 'Stellar'],
  ]

  return (
    <div className="addm">
      <fieldset className="seg addm-ways">
        <legend className="vh">Add money with</legend>
        {ways.map(([w, label]) => (
          <button key={w} type="button" aria-pressed={way === w} onClick={() => setWay(w)}>
            {label}
          </button>
        ))}
      </fieldset>

      {way === 'stellar' ? (
        <>
          <p className="addm-lead addm-stellar">
            <CoinLogo logo="usd-coin" network="stellar" symbol="USDC" />
            <span>
              Send USDC{isTestnet ? ' on testnet' : ''} from any Stellar wallet to this address. It
              lands in seconds.
            </span>
          </p>
          <Qr value={account} label="QR code of your Swipe account’s address" size={184} />
          <CopyValue label="Your Swipe account" value={account} />
        </>
      ) : (
        <>
          <div className="addm-amount">
            <label htmlFor={`${id}-amount`}>How much?</label>
            <div className="addm-amount-box">
              <span aria-hidden="true">$</span>
              <input
                id={`${id}-amount`}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                autoComplete="off"
              />
            </div>
            <div className="addm-quick">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  aria-pressed={amount === q}
                  onClick={() => setAmount(q)}
                >
                  ${q}
                </button>
              ))}
            </div>
          </div>

          {way === 'crypto' ? (
            <div className="addm-coins">
              <label className="vh" htmlFor={`${id}-search`}>
                Find a coin or a network
              </label>
              <input
                id={`${id}-search`}
                type="search"
                className="addm-search"
                placeholder={`Search ${coins?.data.length ?? ''} coins, like “USDT Tron”`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoComplete="off"
              />
              {found.length ? (
                <ul>
                  {found.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        aria-pressed={coin?.id === c.id}
                        onClick={() => setCoin(c)}
                      >
                        <CoinLogo logo={c.logo} network={c.network} symbol={c.symbol} />
                        <span className="addm-coin-name">
                          <strong>{c.symbol}</strong>
                          <small>{c.chain}</small>
                        </span>
                        {coin?.id === c.id ? <Check size={18} /> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">No coin by that name. Try its short name, like BTC.</p>
              )}
            </div>
          ) : (
            <p className="addm-lead">
              Send naira from any Nigerian bank app. It arrives here as dollars.
            </p>
          )}

          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={busy || !good(amount) || (way === 'crypto' && !coin)}
            onClick={() =>
              ask(
                '/v1/topups',
                way === 'crypto'
                  ? { method: 'crypto', account, amount, coin: coin?.id }
                  : { method: 'naira', account, amount },
              )
            }
          >
            {busy
              ? 'One moment…'
              : way === 'naira'
                ? 'Get an account number'
                : coin
                  ? `Add with ${coin.symbol}`
                  : 'Pick a coin'}
          </button>
        </>
      )}
      {problem}
    </div>
  )
}

/** One top-up on its way: what to send and where, then what is happening to it. */
function Following({
  topup: t,
  busy,
  onSent,
}: {
  topup: Topup
  busy: boolean
  onSent: () => void
}) {
  if (t.status === 'credited')
    return (
      <div className="addm-done" role="status">
        <span className="addm-tick" aria-hidden="true">
          <Check size={26} />
        </span>
        <p>
          <strong>${dollars(t.amount)} added.</strong> It’s ready to spend.
        </p>
      </div>
    )
  if (t.status === 'refunded')
    return (
      <p className="addm-lead" role="status">
        <strong>That one didn’t go through.</strong> Nothing was added. If your money left, write to
        Swipe with this reference: <span className="mono">{t.id}</span>
      </p>
    )
  if (t.status === 'expired')
    return (
      <p className="addm-lead" role="status">
        <strong>This one has closed.</strong> Nothing arrived, so nothing was added.
      </p>
    )
  if (t.status !== 'waiting')
    return (
      <div className="addm-moving" role="status">
        <span className="dots" aria-hidden="true" />
        <p>
          <strong>
            {t.status === 'review'
              ? 'Your bank is checking the transfer'
              : 'Your money is coming in'}
          </strong>
          {t.status === 'review'
            ? 'This usually clears within a day. Don’t send it again.'
            : 'It shows here by itself. You can leave this page.'}
        </p>
      </div>
    )

  return (
    <>
      <p className="addm-sum">
        <span>Send</span>
        <strong>
          {t.coin ? (
            <CoinLogo
              logo={t.coin.logo}
              network={t.coin.network}
              symbol={t.coin.symbol}
              size={36}
            />
          ) : null}
          {t.method === 'naira'
            ? `₦${dollars(t.ngn ?? '0')}`
            : `${grouped(t.send ?? '')} ${t.coin?.symbol}`}
        </strong>
        <span>to add about ${dollars(t.amount)}</span>
      </p>
      {t.method === 'naira' && t.bank ? (
        <>
          <p className="addm-bank">
            {t.bank.name}
            <span>{t.bank.account_name}</span>
          </p>
          <CopyValue label="Account number" value={t.bank.account_number} />
          <CopyValue label="Amount" value={t.ngn ?? ''} display={`₦${dollars(t.ngn ?? '0')}`} />
        </>
      ) : (
        <>
          <p className="addm-net">
            <Icon name="shield" size={18} />
            Only {t.coin?.symbol} on {t.coin?.chain}. Anything else is lost.
          </p>
          <Qr value={t.address ?? ''} label="QR code of the address to send to" size={176} />
          <CopyValue label={`${t.coin?.chain} address`} value={t.address ?? ''} />
          {t.memo ? <CopyValue label="Memo (needed)" value={t.memo} /> : null}
          <CopyValue
            label="Amount"
            value={t.send ?? ''}
            display={`${grouped(t.send ?? '')} ${t.coin?.symbol}`}
          />
        </>
      )}
      {t.live ? (
        <div className="addm-moving">
          <span className="dots" aria-hidden="true" />
          <p>Waiting for it to arrive. You can leave this page and come back.</p>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={onSent}
          disabled={busy}
        >
          {busy ? 'Checking…' : 'I’ve sent it'}
        </button>
      )}
      <p className="hint">Send it before {clock(t.expires_at)}.</p>
    </>
  )
}
