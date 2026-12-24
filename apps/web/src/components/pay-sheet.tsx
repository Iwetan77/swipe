'use client'

import { type CSSProperties, type ReactNode, useEffect } from 'react'
import { brandStyle, SWIPE_COLOUR } from '@/lib/brand'
import { dollars, sign } from '@/lib/format'
import { wideness } from './card'
import { SwipeMark } from './swipe-mark'

/**
 * Where customers pay: the business's colour with its name and the price on top, and one plain
 * sheet with the way to pay. It's the business's page, so Swipe only signs the bottom of it.
 */
export function PaySheet({
  brand,
  head,
  leave,
  children,
}: {
  /** The business's colour; null for Swipe's. Undefined while it isn't known yet. */
  brand?: string | null
  head?: ReactNode
  /** The way out, for someone an app sent here. */
  leave?: ReactNode
  children: ReactNode
}) {
  // The phone's own status bar takes the colour too.
  useEffect(() => {
    if (brand === undefined) return
    const bar = document.querySelector('meta[name="theme-color"]')
    const was = bar?.getAttribute('content')
    bar?.setAttribute('content', brand ?? SWIPE_COLOUR)
    return () => {
      if (was) bar?.setAttribute('content', was)
    }
  }, [brand])

  return (
    <main className="pay" style={brandStyle(brand)} data-plain={brand === undefined || undefined}>
      <header className="pay-top">
        <div className="pay-top-in">
          <div className="pay-leave-row">{leave}</div>
          {head}
        </div>
      </header>
      <div className="pay-sheet">
        <div className="pay-sheet-in">{children}</div>
        <a className="pay-powered" href="/" target="_blank" rel="noreferrer">
          Powered by <SwipeMark />
        </a>
      </div>
    </main>
  )
}

/** Who is being paid, how much, and what for. */
export function PayHead(props: {
  /** "Pay ", "Paid to ", or nothing once it's closed. */
  verb: string
  business: string
  amount: string
  asset: string
  note: string | null
}) {
  return (
    <div className="pay-what">
      <h1>
        {props.verb}
        <span>{props.business}</span>
      </h1>
      <p className="pay-amount" style={{ '--wide': wideness(props.amount) } as CSSProperties}>
        {sign(props.asset)}
        {dollars(props.amount)}
      </p>
      {props.note ? <p className="pay-for">{props.note}</p> : null}
    </div>
  )
}

/** Nothing to pay here: the link is wrong, old or closed. */
export function PayNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <PaySheet>
      <div className="pay-notice">
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
    </PaySheet>
  )
}

export function PayLoading() {
  return (
    <PaySheet>
      <div className="pay-loading" role="status" aria-busy="true" aria-label="Loading payment" />
    </PaySheet>
  )
}
