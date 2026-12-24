'use client'

import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect } from 'react'
import type { Appearance } from '@/lib/api'
import { brandStyle, SWIPE_COLOUR } from '@/lib/brand'
import { dollars, sign } from '@/lib/format'
import { wearLook } from '@/lib/look'
import { wideness } from './card'
import { SwipeMark } from './swipe-mark'

/**
 * Where customers pay: a band of colour with the business's name and the price, and one plain
 * sheet with the way to pay. An app that opens it can make it match itself, so Swipe only signs
 * the bottom.
 */
export function PaySheet({
  look,
  head,
  leave,
  children,
}: {
  /** What the app that opened it asked for; null for nothing. Undefined while it isn't known. */
  look?: Appearance | null
  head?: ReactNode
  /** The way out, for someone an app sent here. */
  leave?: ReactNode
  children: ReactNode
}) {
  const color = look === undefined ? undefined : (look?.color ?? SWIPE_COLOUR)
  const theme = look?.theme
  // An app's light or dark is only for its checkout: the customer's own choice comes back after.
  useLayoutEffect(() => (theme ? wearLook(theme) : undefined), [theme])
  // The phone's own status bar takes the colour too.
  useEffect(() => {
    if (color === undefined) return
    const bar = document.querySelector('meta[name="theme-color"]')
    const was = bar?.getAttribute('content')
    bar?.setAttribute('content', color)
    return () => {
      if (was) bar?.setAttribute('content', was)
    }
  }, [color])

  return (
    <main
      className="pay"
      style={brandStyle(look ?? {})}
      data-plain={look === undefined || undefined}
    >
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
