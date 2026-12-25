'use client'

import Link from 'next/link'
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect } from 'react'
import type { Appearance } from '@/lib/api'
import { brandStyle, SWIPE_COLOUR } from '@/lib/brand'
import { dollars, sign } from '@/lib/format'
import { wearLook } from '@/lib/look'
import { RechargeCard, wideness } from './card'
import { CoinBurst } from './coin-burst'
import { SwipeMark } from './swipe-mark'

/**
 * The page around a payment. A shop that charges with Swipe hands its customer Swipe's ticket. A
 * payment opened by someone's app gets a plain sheet instead, in the colours that app asks for.
 */
export function PayPage(props: {
  ticket: boolean
  look?: Appearance | null
  leave?: ReactNode
  verb: string
  business: string
  amount: string
  asset: string
  note: string | null
  /** The number printed on the ticket; null before the payment has one. */
  invoiceId?: string | null
  paid?: boolean
  closed?: boolean
  /** Above the price's own card: who asked them to pay. */
  before?: ReactNode
  /** Under it: the bill, and other ways to go on. */
  after?: ReactNode
  /** The way to pay, or how it went. */
  children: ReactNode
}) {
  if (!props.ticket)
    return (
      <PaySheet look={props.look ?? null} leave={props.leave} head={<PayHead {...props} />}>
        <CoinBurst paid={props.paid ?? false} from=".pay-sheet-in" />
        {props.before}
        {props.children}
        {props.after}
      </PaySheet>
    )
  return (
    <PayTicket>
      <CoinBurst paid={props.paid ?? false} from=".pay-ticket .rcard-stub" />
      {props.before}
      <header className="payee">
        <span className="badge" aria-hidden="true">
          {props.business.trim().charAt(0).toUpperCase()}
        </span>
        <h1>
          {props.verb}
          <span>{props.business}</span>
        </h1>
      </header>
      <RechargeCard
        issuer={props.business}
        amount={props.amount}
        asset={props.asset}
        invoiceId={props.invoiceId ?? null}
        note={props.note}
        void={props.closed}
        labelledBy="pay-amount"
      >
        {props.children}
      </RechargeCard>
      {props.after}
      {props.closed ? null : (
        <p className="pay-foot">
          <strong>Just swipe it.</strong> No app, and Swipe pays the network fee.
        </p>
      )}
      {props.paid ? (
        <Link className="textlink pay-home" href="/">
          Visit Swipe’s home page
        </Link>
      ) : null}
    </PayTicket>
  )
}

function PayTicket({ children }: { children: ReactNode }) {
  return (
    <main className="pay-ticket">
      <header className="pay-ticket-top">
        <SwipeMark />
      </header>
      {children}
    </main>
  )
}

/**
 * A band of colour with the business's name and the price, and one plain sheet with the way to
 * pay. An app that opens it can make it match itself, so Swipe only signs the bottom.
 */
function PaySheet({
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
function PayHead(props: {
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
export function PayNotice(props: { ticket: boolean; title: string; children: ReactNode }) {
  const Page = props.ticket ? PayTicket : PaySheet
  return (
    <Page>
      <div className="pay-notice">
        <h1>{props.title}</h1>
        <p>{props.children}</p>
      </div>
    </Page>
  )
}

export function PayLoading({ ticket }: { ticket: boolean }) {
  const Page = ticket ? PayTicket : PaySheet
  return (
    <Page>
      <div
        className={ticket ? 'rcard rcard-skeleton' : 'pay-loading'}
        role="status"
        aria-busy="true"
        aria-label="Loading payment"
      />
    </Page>
  )
}
