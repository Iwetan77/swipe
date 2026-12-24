import type { CSSProperties, ReactNode } from 'react'
import { dollars, serial } from '@/lib/format'
import { CoinLogo } from './coin-logo'
import { Check } from './icons'

/**
 * About how wide an amount is, in ems, "$" included: figures are even-width, commas and the point
 * are narrow. The card divides its own width by this, so $1,234,567.89 shrinks to fit on one line.
 * Takes "1234.5" or "1,234.5": both are shown the same way.
 */
export const wideness = (amount: string) =>
  [...dollars(amount.replaceAll(',', ''))].reduce((w, c) => w + (/\d/.test(c) ? 0.54 : 0.24), 0.3)

/**
 * A payment as a recharge card: the denomination you can read across a counter, a serial that
 * matches the invoice on the chain, and a paper stub below the perforation for whatever the
 * payer needs (a QR, the swipe, the receipt).
 */
export function RechargeCard(props: {
  issuer: string
  amount: string
  asset: string
  /** The registry invoice id; null before the card is issued. */
  invoiceId: string | null
  /** Shown instead of the serial (e.g. a date on a summary card). */
  serialText?: string
  note?: string | null
  /** Grayscale: the card is spent or void (expired, cancelled). */
  void?: boolean
  children?: ReactNode
  labelledBy?: string
  /** Draws the amount instead of the plain figure (the dashboard rolls it on an odometer). */
  denom?: ReactNode
}) {
  return (
    <article
      className="rcard"
      data-void={props.void || undefined}
      aria-labelledby={props.labelledBy}
    >
      <div className="rcard-face">
        <header className="rcard-top">
          <CoinLogo
            logo={props.asset === 'EURC' ? 'euro-coin' : 'usd-coin'}
            network="stellar"
            symbol={props.asset}
            size={32}
          />
          <span className="vh">{props.asset}</span>
          <span className="rcard-issuer">{props.issuer}</span>
        </header>
        <p
          className="rcard-denom"
          id={props.labelledBy}
          style={{ '--wide': wideness(props.amount) } as CSSProperties}
        >
          <span className="rcard-cur">$</span>
          {props.denom ?? dollars(props.amount)}
        </p>
        <dl className="rcard-meta">
          {props.serialText || props.invoiceId ? (
            <div>
              <dt>{props.serialText ? 'Date' : 'Serial'}</dt>
              <dd className="mono">{props.serialText ?? serial(props.invoiceId as string)}</dd>
            </div>
          ) : null}
          {props.note ? (
            <div>
              <dt>For</dt>
              <dd>{props.note}</dd>
            </div>
          ) : null}
        </dl>
      </div>
      {props.children ? (
        <>
          <div className="rcard-perf" aria-hidden="true" />
          <div className="rcard-stub">{props.children}</div>
        </>
      ) : null}
    </article>
  )
}

/**
 * The silver panel. It covers the result until the chain says so, then scrapes away left to
 * right. Under it: whatever the card reveals (PAID, a receipt).
 */
export function Foil(props: { scraped: boolean; label: ReactNode; children: ReactNode }) {
  return (
    <div className="foil-wrap foil-texture" data-scraped={props.scraped || undefined}>
      <div className="foil-under" aria-hidden={!props.scraped}>
        {props.children}
      </div>
      <div className="foil" aria-hidden={props.scraped}>
        <span className="foil-label">{props.label}</span>
      </div>
    </div>
  )
}

/** What the foil reveals: PAID, stamped in card blue, with how and when underneath. */
export function PaidStamp({ children }: { children: ReactNode }) {
  return (
    <div className="paid-stamp" role="status">
      <span className="paid-word">PAID</span>
      <span className="paid-detail">
        <span className="paid-check" aria-hidden="true">
          <Check size={14} />
        </span>
        <span>{children}</span>
      </span>
    </div>
  )
}
