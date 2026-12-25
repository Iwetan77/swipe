'use client'

import { Icon } from '@swipe/ui'
import { useEffect, useState } from 'react'
import { type Recipient, SwipeApiError } from '@/lib/api'
import { NotChecked } from '@/lib/focus'
import { dollars, shortAddress, txUrl } from '@/lib/format'
import { AccountNotOpened, sendDollars, type Wallet } from '@/lib/wallet'
import { AmountField, goodAmount, isShort } from './amount-field'
import { Qr, Wallet as WalletIcon } from './icons'
import { nameOf, PayeeField, readAddress } from './payee-field'
import { SwipeToPay } from './swipe'
import './send-money.css'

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
  const [typed, setTyped] = useState(startTo)
  const [amount, setAmount] = useState('')
  const [who, setWho] = useState<Recipient | null>(null)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ amount: string; who: string; hash: string } | null>(null)
  const address = readAddress(typed)
  useEffect(() => onBusy?.(phase === 'busy'), [phase, onBusy])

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
      <PayeeField
        label="Who to?"
        value={typed}
        onValue={setTyped}
        account={account}
        onWho={setWho}
        busy={phase === 'busy'}
      >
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
      </PayeeField>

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
