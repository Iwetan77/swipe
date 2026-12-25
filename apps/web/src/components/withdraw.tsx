'use client'

import { Icon } from '@swipe/ui'
import { type ReactNode, useCallback, useEffect, useId, useState } from 'react'
import { api, type Coin, SwipeApiError, type Withdrawal, type WithdrawOptions } from '@/lib/api'
import { dollars, grouped, shortAddress, txUrl } from '@/lib/format'
import { type Wallet, withdrawDollars } from '@/lib/wallet'
import { AmountField, goodAmount, isShort } from './amount-field'
import { CoinLogo } from './coin-logo'
import { CoinPicker } from './coin-picker'
import { Bank } from './icons'
import { SendMoney, words } from './send-money'
import { SwipeToPay } from './swipe'
import './withdraw.css'

type Way = 'bank' | 'crypto' | 'person'

const NONE: WithdrawOptions = {
  available: false,
  preview: true,
  coins: [],
  banks: [],
  min: '0',
  max: '0',
}

const naira = (s: string) =>
  `₦${Number(s).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** What dollars come to in a coin, to six figures and rounded down. */
function coinsFor(amount: string, coin: Coin): string {
  const n = Number(amount) / coin.price
  const places = Math.max(2, 6 - Math.ceil(Math.log10(n)))
  const unit = 10 ** places
  return (Math.floor(n * unit + 1e-9) / unit).toFixed(places).replace(/\.?0+$/, '')
}

type Props = {
  account: string
  /** What the account holds, as "12.5"; null while it loads. */
  balance: string | null
  /** Opens the account with the owner's passkey. */
  open: () => Promise<Wallet>
  /** Who to send to, when the page was opened from their code. */
  to?: string
  onSent?: () => void
  /** Takes the person to where they can add money. */
  onShort?: () => void
  /** While money is on its way, leaving would hide how it went. */
  onBusy?: (busy: boolean) => void
}

/** Money out of a Swipe account: to a bank, to a wallet on any network, or to a person. */
export function Withdraw(props: Props) {
  const [options, setOptions] = useState<WithdrawOptions | null>(null)
  const [way, setWay] = useState<Way | null>(props.to ? 'person' : null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (props.to) setWay('person')
  }, [props.to])
  const load = useCallback(() => {
    setFailed(false)
    api<WithdrawOptions>('/v1/withdrawals/options').then(setOptions, (err) =>
      // A server without this route can't do it yet; anything else is worth another try.
      err instanceof SwipeApiError && err.status === 404 ? setOptions(NONE) : setFailed(true),
    )
  }, [])
  useEffect(load, [load])

  const back = (
    <button type="button" className="out-back" onClick={() => setWay(null)} disabled={busy}>
      <Icon name="back" size={18} /> Somewhere else
    </button>
  )

  if (way === 'person')
    return (
      <div className="out">
        {back}
        <SendMoney {...props} onBusy={setBusy} />
      </div>
    )
  if (way && options?.available)
    return (
      <div className="out">
        {back}
        {way === 'bank' ? (
          <ToBank {...props} options={options} onBusy={setBusy} />
        ) : (
          <ToCoin {...props} options={options} onBusy={setBusy} />
        )}
      </div>
    )

  const off = options?.available === false
  return (
    <div className="out">
      <ul className="out-ways">
        <WayTo
          icon={<Bank size={26} />}
          title="My bank"
          sub={off ? 'Not available yet' : 'Naira, to any Nigerian bank'}
          disabled={!options?.available}
          onClick={() => setWay('bank')}
        />
        <WayTo
          icon={<CoinLogo logo="bitcoin" symbol="BTC" size={30} />}
          title="A crypto wallet"
          sub={off ? 'Not available yet' : 'Bitcoin, Solana and more'}
          disabled={!options?.available}
          onClick={() => setWay('crypto')}
        />
        <WayTo
          icon={<Icon name="user" size={26} />}
          title="Someone on Swipe"
          sub="Or any Stellar wallet. No fees"
          onClick={() => setWay('person')}
        />
      </ul>
      {failed ? (
        <p className="error" role="alert">
          Banks and wallets did not load.{' '}
          <button type="button" className="out-retry" onClick={load}>
            Try again
          </button>
        </p>
      ) : null}
    </div>
  )
}

function WayTo(props: {
  icon: ReactNode
  title: string
  sub: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <li>
      <button type="button" disabled={props.disabled} onClick={props.onClick}>
        <span className="out-icon" aria-hidden="true">
          {props.icon}
        </span>
        <span className="out-way">
          <strong>{props.title}</strong>
          <small>{props.sub}</small>
        </span>
        <Icon name="chevron" size={20} />
      </button>
    </li>
  )
}

function ToBank({ options, ...props }: Props & { options: WithdrawOptions }) {
  const id = useId()
  const [bank, setBank] = useState('')
  const [number, setNumber] = useState('')
  const [holder, setHolder] = useState<{ name?: string; problem?: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [quote, setQuote] = useState<{
    of: string
    ngn?: string
    fee?: string
    problem?: string
  } | null>(null)
  const typed = number.length === 10 && bank !== ''

  // Whose account it is, as soon as there's a bank and ten digits.
  useEffect(() => {
    setHolder(null)
    if (!typed) return
    let gone = false
    api<{ account_name: string }>('/v1/withdrawals/bank', {
      method: 'POST',
      json: { bank_code: bank, account_number: number },
    }).then(
      (r) => !gone && setHolder({ name: r.account_name }),
      (e) => !gone && setHolder({ problem: said(e, 'Could not find that account. Try again.') }),
    )
    return () => {
      gone = true
    }
  }, [bank, number, typed])

  // The naira, a moment after the typing stops.
  useEffect(() => {
    if (!goodAmount(amount)) return
    let gone = false
    const t = setTimeout(() => {
      api<{ ngn: string; fee_ngn: string }>('/v1/withdrawals/naira', {
        method: 'POST',
        json: { amount },
      }).then(
        (q) => !gone && setQuote({ of: amount, ngn: q.ngn, fee: q.fee_ngn }),
        (e) =>
          !gone && setQuote({ of: amount, problem: said(e, 'No price right now. Try again.') }),
      )
    }, 300)
    return () => {
      gone = true
      clearTimeout(t)
    }
  }, [amount])
  const q = quote?.of === amount ? quote : null

  return (
    <Out
      {...props}
      preview={options.preview}
      amount={amount}
      onAmount={setAmount}
      ready={Boolean(holder?.name && q?.ngn)}
      gets={q?.ngn ? naira(q.ngn) : null}
      small={q?.ngn ? `after a ${naira(q.fee ?? '0')} bank fee` : null}
      problem={q?.problem}
      ask={{ method: 'bank', bank_code: bank, account_number: number }}
      agrees={(w) => Number(w.ngn) >= Number(q?.ngn) * 0.99}
    >
      <div className="field">
        <label htmlFor={`${id}-bank`}>Which bank?</label>
        <select id={`${id}-bank`} value={bank} onChange={(e) => setBank(e.target.value)}>
          <option value="">Choose a bank</option>
          {options.banks.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-number`}>Account number</label>
        <input
          id={`${id}-number`}
          inputMode="numeric"
          value={number}
          onChange={(e) => setNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
          placeholder="10 digits"
          autoComplete="off"
          aria-describedby={`${id}-holder`}
        />
        <p className="sendm-who" id={`${id}-holder`} aria-live="polite">
          {holder?.name ? (
            <span className="sendm-found">
              <Icon name="user" size={18} /> {holder.name}
            </span>
          ) : holder?.problem ? (
            <span className="error">{holder.problem}</span>
          ) : typed ? (
            'Checking whose that is…'
          ) : (
            'The name on it shows here, so you can check.'
          )}
        </p>
      </div>
    </Out>
  )
}

function ToCoin({ options, ...props }: Props & { options: WithdrawOptions }) {
  const id = useId()
  const [coin, setCoin] = useState<Coin | null>(null)
  const [address, setAddress] = useState('')
  const [amount, setAmount] = useState('')
  const gets = coin && goodAmount(amount) ? coinsFor(amount, coin) : null

  if (!coin)
    return (
      <>
        <h3 className="out-ask">Which coin should arrive?</h3>
        <CoinPicker coins={options.coins} coin={null} onPick={setCoin} />
      </>
    )
  return (
    <Out
      {...props}
      preview={options.preview}
      amount={amount}
      onAmount={setAmount}
      ready={address.trim().length > 1}
      gets={gets ? `${grouped(gets)} ${coin.symbol}` : null}
      small={gets ? `on ${coin.chain}, at today’s price` : null}
      ask={{ method: 'crypto', coin: coin.id, address: address.trim() }}
      agrees={(w) => Number(w.gets) >= Number(gets) * 0.99}
    >
      <button type="button" className="out-coin" onClick={() => setCoin(null)}>
        <CoinLogo logo={coin.logo} network={coin.network} symbol={coin.symbol} />
        <span className="out-way">
          <strong>{coin.symbol}</strong>
          <small>{coin.chain}</small>
        </span>
        <span className="out-change">Change</span>
      </button>
      <div className="field">
        <label htmlFor={`${id}-address`}>Your {coin.chain} address</label>
        <input
          id={`${id}-address`}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Paste it here"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <p className="sendm-who">
          Only a {coin.chain} address. Sent to another network, it’s lost.
        </p>
      </div>
    </Out>
  )
}

const said = (err: unknown, otherwise: string) =>
  err instanceof SwipeApiError && err.status < 500 ? err.message : otherwise

/** The half both ways share: how much, what arrives, the swipe, and following it out. */
function Out(
  props: Props & {
    preview: boolean
    amount: string
    onAmount: (amount: string) => void
    ready: boolean
    /** What arrives, in words. */
    gets: string | null
    small: string | null
    problem?: string
    ask:
      | { method: 'crypto'; coin: string; address: string }
      | {
          method: 'bank'
          bank_code: string
          account_number: string
        }
    agrees: (w: Withdrawal) => boolean
    children: ReactNode
  },
) {
  const { amount, gets, onSent, onBusy } = props
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [out, setOut] = useState<Withdrawal | null>(null)
  const short = isShort(amount, props.balance)
  useEffect(() => onBusy?.(phase === 'busy'), [phase, onBusy])

  // Follows it until there is nothing more to hear.
  const ref = out?.id
  const over = !out || out.status === 'done' || out.status === 'failed'
  useEffect(() => {
    if (over || !ref) return
    const t = setInterval(async () => {
      // A missed look is only a late one: the next asks again.
      const w = await api<Withdrawal>(`/v1/withdrawals/${ref}`).catch(() => null)
      if (!w) return
      setOut(w)
      if (w.status !== 'sending') onSent?.()
    }, 2500)
    return () => clearInterval(t)
  }, [over, ref, onSent])

  async function send() {
    setError(null)
    setPhase('busy')
    setStep('Opening your account…')
    try {
      const wallet = await props.open()
      setOut(await withdrawDollars(wallet, { amount, ...props.ask }, props.agrees, setStep))
      setPhase('done')
    } catch (err) {
      setPhase('idle')
      setError(words(err))
    }
    onSent?.()
  }

  if (out)
    return (
      <Gone
        w={out}
        onAgain={() => {
          setOut(null)
          setPhase('idle')
          props.onAmount('')
        }}
      />
    )

  return (
    <>
      <fieldset className="out-where" disabled={phase === 'busy'}>
        <legend className="vh">Where it goes</legend>
        {props.children}
      </fieldset>
      <AmountField
        amount={amount}
        onAmount={props.onAmount}
        balance={props.balance}
        busy={phase === 'busy'}
        onShort={props.onShort}
      />
      <div className="out-gets" aria-live="polite">
        <span>{props.ask.method === 'crypto' ? 'You get about' : 'You get'}</span>
        <strong>{gets ?? '…'}</strong>
        {props.problem ? (
          <small className="error">{props.problem}</small>
        ) : props.small ? (
          <small>{props.small}</small>
        ) : null}
      </div>
      {props.preview ? (
        <p className="out-preview">
          <strong>A preview for now.</strong> The dollars leave your account, but nothing reaches{' '}
          {props.ask.method === 'bank' ? 'the bank' : 'the other wallet'} yet.
        </p>
      ) : null}
      <SwipeToPay
        label={goodAmount(amount) ? `Withdraw $${dollars(amount)}` : 'Swipe to withdraw'}
        hint="Let go to withdraw"
        verb="withdraw this money"
        busyLabel={step}
        doneLabel="Sent"
        phase={phase}
        disabled={!props.ready || !goodAmount(amount) || short || !gets}
        onCommit={send}
      />
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : (
        <p className="hint">Your face or fingerprint confirms it. It can’t be taken back.</p>
      )}
    </>
  )
}

/** A withdrawal that has been signed: on its way, out, or not gone after all. */
function Gone({ w, onAgain }: { w: Withdrawal; onAgain: () => void }) {
  const where = w.bank
    ? `${w.bank.name} ${w.bank.account_number.slice(-4)}`
    : shortAddress(w.address ?? '')
  const what = w.bank ? naira(w.ngn ?? '0') : `${grouped(w.gets ?? '')} ${w.coin?.symbol}`
  const proof = w.tx ? (
    <a href={txUrl(w.tx)} target="_blank" rel="noreferrer">
      Proof
    </a>
  ) : null

  if (w.status === 'failed')
    return (
      <>
        <p role="status">
          <strong>That didn’t go through.</strong> Your ${dollars(w.amount)} is still in your
          account.
        </p>
        <button type="button" className="btn btn-quiet btn-block" onClick={onAgain}>
          Try again
        </button>
      </>
    )
  if (w.status !== 'done')
    return (
      <div className="addm-moving" role="status">
        <span className="dots" aria-hidden="true" />
        <p>
          <strong>
            {what} to {where}
          </strong>
          {w.status === 'sent' ? (
            <>
              ${dollars(w.amount)} has left your account. {proof}
            </>
          ) : (
            'Still confirming. Don’t send it again.'
          )}
        </p>
      </div>
    )
  return (
    <>
      <div className="sendm-done" role="status">
        <span className="sendm-tick" aria-hidden="true">
          <Icon name="check" size={26} />
        </span>
        <p>
          <strong>${dollars(w.amount)} withdrawn.</strong>
          {w.preview
            ? `This is a preview, so the ${what} won’t reach ${where}.`
            : `${what} is in ${where}.`}{' '}
          {proof}
        </p>
      </div>
      <button type="button" className="btn btn-quiet btn-block" onClick={onAgain}>
        Withdraw more
      </button>
    </>
  )
}
