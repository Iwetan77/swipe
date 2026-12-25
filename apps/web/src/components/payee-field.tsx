'use client'

import { Icon } from '@swipe/ui'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { api, type Recipient, SwipeApiError } from '@/lib/api'
import { shortAddress } from '@/lib/format'
import { Wallet as WalletIcon } from './icons'
import './send-money.css'

type Look = { address: string; who?: Recipient; problem?: string }

/** An address on its own, or one inside a link from someone's Receive screen. */
export function readAddress(typed: string): string {
  const inLink = /[?&]to=([A-Z0-9]+)/.exec(typed)?.[1]
  return inLink ?? typed.trim()
}

export const nameOf = (r: Recipient) =>
  r.name ?? `${r.kind === 'swipe' ? 'Swipe account' : 'Stellar wallet'} ${shortAddress(r.account)}`

/**
 * Where money is going, as a link or an address. Whose it is shows before anything is signed,
 * because nobody can take a payment back.
 */
export function PayeeField({
  label,
  value,
  onValue,
  account,
  onWho,
  busy,
  children,
}: {
  label: string
  value: string
  onValue: (typed: string) => void
  /** The account the money leaves, which can't also be where it goes. */
  account: string
  /** Whose address it is; null while that isn't known, or when money must not go there. */
  onWho: (who: Recipient | null) => void
  busy: boolean
  children?: ReactNode
}) {
  const id = useId()
  const [look, setLook] = useState<Look | null>(null)
  const address = readAddress(value)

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
  useEffect(() => onWho(who ?? null), [who, onWho])

  /** Not every browser lets a page read what was copied; then the box is ready to paste into. */
  async function paste() {
    const copied = await navigator.clipboard?.readText?.().catch(() => '')
    if (copied) onValue(copied.trim())
    else document.getElementById(`${id}-to`)?.focus()
  }

  return (
    <div className="field">
      <div className="sendm-amount-top">
        <label htmlFor={`${id}-to`}>{label}</label>
        {value ? null : (
          <button type="button" onClick={paste} disabled={busy}>
            Paste
          </button>
        )}
      </div>
      <input
        id={`${id}-to`}
        value={value}
        onChange={(e) => onValue(e.target.value)}
        placeholder="Paste their link or address"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={busy}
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
      {children}
    </div>
  )
}
