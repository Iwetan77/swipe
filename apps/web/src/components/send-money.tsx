'use client'

import { Icon } from '@swipe/ui'
import { useEffect, useId, useState } from 'react'
import { api, type Recipient, SwipeApiError } from '@/lib/api'
import { NotChecked } from '@/lib/focus'
import { dollars, shortAddress, txUrl } from '@/lib/format'
import { AccountNotOpened, sendDollars, type Wallet } from '@/lib/wallet'
import { AmountField, goodAmount, isShort } from './amount-field'
import { Qr, Wallet as WalletIcon } from './icons'
import { SwipeToPay } from './swipe'
import './send-money.css'

type Look = { address: string; who?: Recipient; problem?: string }

/** An address on its own, or one inside a link from someone's Receive screen. */
export function readAddress(typed: string): string {
  const inLink = /[?&]to=([A-Z0-9]+)/.exec(typed)?.[1]
  return inLink ?? typed.trim()
}

const nameOf = (r: Recipient) =>
  r.name ?? `${r.kind === 'swipe' ? 'Swipe account' : 'Stellar wallet'} ${shortAddress(r.account)}`

/**
 * Send dollars out of an account: to a shop, a friend's Swipe account or any Stellar wallet. Who
 * they are shows before anything is signed, because nobody can take this back.
 */
export function SendMoney({
  account,
  balance,
  open,
  to: startTo = '',
  onSent,
  onShort,
  onBusy,
}: {
  account: string
  /** What the account holds, as "12.5"; null while it loads. */
  balance: string | null
  /** Opens the account with the owner's passkey. */
  open: () => Promise<Wallet>
  to?: string
  onSent?: () => void
  /** Takes the person to where they can add money. */
  onShort?: () => void
  /** While money is on its way, leaving would hide how it went. */
  onBusy?: (busy: boolean) => void
}) {
  const id = useId()
  const [typed, setTyped] = useState(startTo)
  const [amount, setAmount] = useState('')
  const [look, setLook] = useState<Look | null>(null)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ amount: string; who: string; hash: string } | null>(null)
  const address = readAddress(typed)
  useEffect(() => onBusy?.(phase === 'busy'), [phase, onBusy])

  // Who is there, a moment after the typing stops.
  useEffect(() => {
    setLook(null)
    if (address.length < 20) return
    let gone = false
    const t = setTimeout(() => {
      api<Recipient>(`/v1/recipients/${encodeURIComponent(address)}`).then(
        (who) =>
          !gone &&
          setLook(
            who.account === account
              ? { address, problem: 'That is your own account.' }
              : { address, who },
          ),
        (err) =>
          !gone &&
          setLook({
            address,
            problem:
              err instanceof SwipeApiError
                ? err.message
                : 'Could not check that address. Try again.',
          }),
      )
    }, 300)
    return () => {
      gone = true
      clearTimeout(t)
    }
  }, [address, account])

  const who = look?.address === address ? look.who : undefined
  const short = isShort(amount, balance)

  async function send() {
    if (!who || !goodAmount(amount)) return
    setError(null)
    setPhase('busy')
    setStep('Opening your account…')
    try {
      const wallet = await open()
      const hash = await sendDollars(wallet, { to: address, amount }, setStep)
      setPhase('done')
      setSent({ amount, who: nameOf(who), hash })
      onSent?.()
    } catch (err) {
      setPhase('idle')
      setError(words(err))
      onSent?.()
    }
  }

  /** Not every browser lets a page read what was copied; then the box is ready to paste into. */
  async function paste() {
    const copied = await navigator.clipboard?.readText?.().catch(() => '')
    if (copied) setTyped(copied.trim())
    else document.getElementById(`${id}-to`)?.focus()
  }

  function again() {
    setSent(null)
    setPhase('idle')
    setTyped('')
    setAmount('')
  }

  if (sent)
    return (
      <div className="sendm">
        <div className="sendm-done" role="status">
          <span className="sendm-tick" aria-hidden="true">
            <Icon name="check" size={26} />
          </span>
          <p>
            <strong>${dollars(sent.amount)} sent.</strong> {sent.who} has it now.{' '}
            <a href={txUrl(sent.hash)} target="_blank" rel="noreferrer">
              Proof
            </a>
          </p>
        </div>
        <button type="button" className="btn btn-quiet btn-block" onClick={again}>
          Send more
        </button>
      </div>
    )

  return (
    <div className="sendm">
      <div className="field">
        <div className="sendm-amount-top">
          <label htmlFor={`${id}-to`}>Who to?</label>
          {typed ? null : (
            <button type="button" onClick={paste} disabled={phase === 'busy'}>
              Paste
            </button>
          )}
        </div>
        <input
          id={`${id}-to`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Paste their link or address"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          disabled={phase === 'busy'}
          aria-describedby={`${id}-who`}
        />
        <p className="sendm-who" id={`${id}-who`} aria-live="polite">
          {who ? (
            <span className="sendm-found">
              {who.kind === 'swipe' ? <Icon name="user" size={18} /> : <WalletIcon size={18} />}{' '}
              {nameOf(who)}
            </span>
          ) : look?.problem ? (
            <span className="error">{look.problem}</span>
          ) : address.length >= 20 ? (
            'Checking who that is…'
          ) : (
            'Their name shows here before you send.'
          )}
        </p>
        {address ? null : (
          <ul className="sendm-how">
            <li>
              <Qr size={20} />
              <span>
                <strong>They’re with you?</strong> They open My wallet, then Receive. Scan that code
                with your camera.
              </span>
            </li>
            <li>
              <Icon name="external" size={20} />
              <span>
                <strong>Somewhere else?</strong> Ask them to share their link from Receive, and
                paste it here.
              </span>
            </li>
            <li>
              <WalletIcon size={20} />
              <span>
                <strong>Not on Swipe?</strong> Paste the address of any Stellar wallet that takes
                USDC.
              </span>
            </li>
          </ul>
        )}
      </div>

      <AmountField
        amount={amount}
        onAmount={setAmount}
        balance={balance}
        busy={phase === 'busy'}
        onShort={onShort}
      />

      <SwipeToPay
        label={goodAmount(amount) ? `Swipe to send $${dollars(amount)}` : 'Swipe to send'}
        hint="Let go to send"
        verb="send this money"
        busyLabel={step}
        doneLabel="Sent"
        phase={phase}
        disabled={!who || !goodAmount(amount) || short}
        onCommit={send}
      />
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : (
        <p className="hint">It can’t be taken back, so check who it’s going to. No fees.</p>
      )}
    </div>
  )
}

/** What went wrong with money on its way out, without guessing that it stayed. */
export function words(err: unknown): string {
  if (err instanceof SwipeApiError)
    // No answer is not a no: the money may have gone.
    return err.status >= 500
      ? 'We couldn’t confirm that. Check your balance before you try again.'
      : err.message
  if (err instanceof AccountNotOpened || err instanceof NotChecked) return err.message
  console.warn('send failed', err)
  return 'We couldn’t confirm that. Check your balance before you try again.'
}
