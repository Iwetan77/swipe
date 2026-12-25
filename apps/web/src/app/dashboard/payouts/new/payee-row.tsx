'use client'

import { Icon } from '@swipe/ui'
import { type KeyboardEvent, useEffect, useId, useState } from 'react'
import { Wallet as WalletIcon } from '@/components/icons'
import { typedAmount } from '@/lib/format'
import { addressIn, amountOf, isAddress, type Payee } from '@/lib/payees'
import { type Found, findPayee, knownPayee } from './find'

/** What stops this person being paid, in words that say how to fix it; null when nothing does. */
export function wrongWith(p: Payee, own: string, found?: Found): string | null {
  if (!p.to) return 'Add their address or link.'
  if (!isAddress(p.to)) return 'That address isn’t right. Ask them to share it from Receive.'
  if (p.to.toUpperCase() === own) return 'That is this business’s own account.'
  if (found?.stop) return found.stop
  if (amountOf(p) === null) return 'Add how much to pay them.'
  return null
}

/** One person: who they are, where their money goes and how much, on a single strip. */
export function PayeeRow({
  payee,
  like,
  own,
  sign,
  asset,
  tried,
  alone,
  onChange,
  onRemove,
  onPaste,
  onEnter,
}: {
  payee: Payee
  /** A name to show as an example while the box is empty. */
  like: string
  /** The business's own account, which can't be on its own payout. */
  own: string
  sign: string
  asset: 'USDC' | 'EURC'
  /** The owner has asked to go on, so everything missing is said. */
  tried: boolean
  /** The only strip left: there is nothing to remove. */
  alone: boolean
  onChange: (p: Payee) => void
  onRemove: () => void
  /** Text that was copied from a sheet. True if it was taken as a list. */
  onPaste: (text: string) => boolean
  /** Enter in the amount goes on to the next person. */
  onEnter: () => void
}) {
  const id = useId()
  const [found, setFound] = useState<Found | undefined>(() => knownPayee(payee.to))
  const [left, setLeft] = useState(false)

  useEffect(() => {
    setFound(knownPayee(payee.to))
    if (!isAddress(payee.to) || payee.to.toUpperCase() === own) return
    let gone = false
    findPayee(payee.to).then((f) => !gone && setFound(f))
    return () => {
      gone = true
    }
  }, [payee.to, own])

  const wrong = wrongWith(payee, own, found)
  // Say it once it can't be a half-typed address: they have left the box, or tried to go on.
  const say = tried
    ? wrong
    : payee.to && (left || isAddress(payee.to)) && (!isAddress(payee.to) || found?.stop)
      ? wrong
      : payee.to.toUpperCase() === own
        ? wrong
        : null
  const note = say ?? (asset === 'USDC' ? found?.warn : undefined)
  const who = found?.who
  // Their own name fills the empty name box, so the badge only repeats it beside a different one.
  const badge = (payee.name && who?.name) || (who?.kind === 'swipe' ? 'On Swipe' : 'Wallet')
  const set = (part: Partial<Payee>) => onChange({ ...payee, ...part })
  const paste = (e: React.ClipboardEvent) => {
    if (onPaste(e.clipboardData.getData('text'))) e.preventDefault()
  }
  /** Enter goes on to the next box, as in a sheet. It never sends the form half filled. */
  const next = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const boxes = [...(e.currentTarget.closest('li')?.querySelectorAll('input') ?? [])]
    const after = boxes[boxes.indexOf(e.currentTarget) + 1]
    if (after) after.focus()
    else onEnter()
  }
  const box = {
    onPaste: paste,
    onKeyDown: next,
    autoComplete: 'off',
    'aria-describedby': note ? `${id}-note` : undefined,
  }

  return (
    <li className="payee" data-wrong={say ? '' : undefined}>
      <div className="payee-strip">
        <div className="payee-name">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            {...box}
            id={`${id}-name`}
            value={payee.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder={who?.name ?? like}
            maxLength={80}
          />
        </div>
        <div className="payee-to">
          <label htmlFor={`${id}-to`}>Address</label>
          <div>
            <input
              {...box}
              id={`${id}-to`}
              value={payee.to}
              onChange={(e) => {
                setLeft(false)
                set({ to: addressIn(e.target.value) })
              }}
              onBlur={() => setLeft(true)}
              placeholder="Paste it here"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={say !== null && (!isAddress(payee.to) || Boolean(found?.stop))}
            />
            {who && !note ? (
              <span className="payee-who">
                {who.kind === 'swipe' ? <Icon name="check" size={16} /> : <WalletIcon size={16} />}
                <span>{badge}</span>
              </span>
            ) : null}
          </div>
        </div>
        <div className="payee-amount">
          <label htmlFor={`${id}-amount`}>Amount</label>
          <div>
            <span aria-hidden="true">{sign}</span>
            <input
              {...box}
              id={`${id}-amount`}
              inputMode="decimal"
              value={payee.amount}
              onChange={(e) => set({ amount: typedAmount(e.target.value) })}
              placeholder="0.00"
              aria-invalid={say !== null && amountOf(payee) === null}
            />
          </div>
        </div>
        <button
          type="button"
          className="payee-remove"
          onClick={onRemove}
          disabled={alone}
          aria-label={`Remove ${payee.name || who?.name || 'this person'}`}
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      {note ? (
        <p className={say ? 'payee-note error' : 'payee-note'} id={`${id}-note`}>
          {note}
        </p>
      ) : null}
    </li>
  )
}
