'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { api, type Intent } from '@/lib/api'
import { ago, dollars } from '@/lib/format'
import { Coin } from './coin'

/**
 * The last payment, shown landing in the shop's account. `at` is when it was paid, and null
 * before the first one. Each new payment drops its coin in again.
 */
export function Landed({ at }: { at: string | null }) {
  const [paid, setPaid] = useState<{ at: string; intent: Intent | null } | null>(null)

  useEffect(() => {
    if (!at) return
    let gone = false
    // The list runs by when a charge was made, and an old one can be the last to be paid.
    api<{ data: Intent[] }>('/v1/payment_intents?status=paid&limit=200').then(
      (list) => {
        if (!gone) setPaid({ at, intent: list.data.find((i) => i.paid_at === at) ?? null })
      },
      () => {
        if (!gone) setPaid({ at, intent: null })
      },
    )
    return () => {
      gone = true
    }
  }, [at])

  if (!at)
    return (
      <p className="landed" data-empty>
        <span className="landed-coin" aria-hidden="true" />
        <strong>Your first payment will land here.</strong>
      </p>
    )
  if (!paid) return <div className="landed" aria-busy="true" />
  return <Strip key={paid.at} at={paid.at} intent={paid.intent} />
}

function Strip({ at, intent }: { at: string; intent: Intent | null }) {
  const coin = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(false)

  // The section sits low on the page, so the coin waits until someone can see it drop.
  useEffect(() => {
    if (!coin.current) return
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        setSeen(true)
        watch.disconnect()
      },
      { threshold: 0.6 },
    )
    watch.observe(coin.current)
    return () => watch.disconnect()
  }, [])

  const body = (
    <>
      <span ref={coin} className="landed-coin" data-seen={seen || undefined}>
        <Coin size={40} />
      </span>
      <span className="landed-text">
        <strong>
          {intent ? `$${dollars(intent.amount)} landed here` : 'A payment landed here'}
        </strong>
        <span>
          {ago(at)}
          {intent?.description ? ` · ${intent.description}` : ''}
        </span>
      </span>
    </>
  )
  return intent ? (
    <Link href={`/dashboard/payments/${intent.id}`} className="landed">
      {body}
    </Link>
  ) : (
    <p className="landed">{body}</p>
  )
}
