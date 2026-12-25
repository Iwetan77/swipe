'use client'

import { Icon } from '@swipe/ui'
import { useEffect, useState } from 'react'
import type { CheckoutView } from '@/lib/api'
import { copyText } from '@/lib/copy-text'
import { dollars, sign, txUrl } from '@/lib/format'
import { Foil, PaidStamp } from './card'
import { Check, External } from './icons'

/** What a paid payment shows: that it's paid, when, and the proof. */
export function Receipt({ view, ticket }: { view: CheckoutView; ticket: boolean }) {
  // In the reader's own time zone, which only their browser knows.
  const [when, setWhen] = useState<string | null>(null)
  useEffect(() => {
    if (!view.paid_at) return
    const at = new Date(view.paid_at)
    setWhen(at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))
  }, [view.paid_at])
  const back = Number(view.amount_refunded ?? 0)
  const details = (
    <>
      {when}
      {view.paid_tx ? (
        <>
          {' · '}
          <a href={txUrl(view.paid_tx)} target="_blank" rel="noreferrer">
            Proof <External size={14} />
          </a>
        </>
      ) : null}
      {back > 0 ? (
        <span className="receipt-back">
          {back >= Number(view.amount)
            ? 'Refunded in full'
            : `${sign(view.asset)}${dollars(view.amount_refunded ?? '0')} of it was refunded`}
        </span>
      ) : null}
    </>
  )
  if (ticket)
    return (
      <Foil scraped label="">
        <PaidStamp>{details}</PaidStamp>
      </Foil>
    )
  return (
    <div className="pay-paid" role="status">
      <span className="pay-tick" aria-hidden="true">
        <Check size={34} />
      </span>
      <h2>Paid</h2>
      <p>{details}</p>
    </div>
  )
}

/**
 * Send the receipt to someone. It has an address of its own: a chat app that already showed the
 * pay link would show the unpaid picture again.
 */
export function ShareReceipt({
  id,
  to,
  className = 'btn btn-quiet btn-block',
}: {
  id: string
  /** The business that was paid. */
  to: string
  className?: string
}) {
  const [said, setSaid] = useState<string | null>(null)
  async function share() {
    // The page may name its network, and the receipt lives on the same one.
    const net = new URLSearchParams(window.location.search).get('network')
    const url = `${window.location.origin}/receipt/${id}${net ? `?network=${net}` : ''}`
    if (navigator.share) {
      await navigator.share({ title: `Receipt from ${to}`, url }).catch(() => {})
      return
    }
    setSaid((await copyText(url)) ? 'Link copied' : url)
    setTimeout(() => setSaid(null), 2400)
  }
  return (
    <button type="button" className={className} onClick={share}>
      <Icon name="upload" size={18} />
      <span aria-live="polite">{said ?? 'Share the receipt'}</span>
    </button>
  )
}
