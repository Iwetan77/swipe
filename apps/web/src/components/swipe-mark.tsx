import { Coin } from './coin'

/**
 * The Swipe wordmark: "swipe" with a gold coin for the dot of the i, and a tangerine swipe
 * underneath that ends in an arrow. The i's own dot is clipped away so the coin sits centred
 * over the stem; every offset is in em, so it holds at any size (measured on Bricolage 800 at
 * opsz 96: stem top 0.528em above the baseline, stem centre 0.1165em from the i's origin).
 */
export function SwipeMark({
  className,
  swoosh = true,
}: {
  className?: string
  /** The arrow underneath. Off where the mark has to sit in a tight row. */
  swoosh?: boolean
}) {
  return (
    <span className={`mark ${className ?? ''}`} role="img" aria-label="Swipe">
      <span className="mark-word" aria-hidden="true">
        sw
        <span className="mark-i">
          <span className="mark-stem">i</span>
          <Coin className="mark-coin" />
        </span>
        pe
      </span>
      {swoosh ? (
        <svg
          className="mark-swoosh"
          viewBox="0 0 200 24"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M5 15C62 9 128 8 186 12"
            fill="none"
            stroke="var(--tang)"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            d="M176 4l13 8-13 8"
            fill="none"
            stroke="var(--tang)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
    </span>
  )
}
