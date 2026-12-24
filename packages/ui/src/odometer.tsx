'use client'

import { type CSSProperties, useEffect, useRef, useState } from 'react'

/**
 * Two turns of 0 to 9, so any digit can go once around and still land. The 9 before and the 0 after
 * are what shows when a reel swings a little past its end as it settles.
 */
const REEL = Array.from({ length: 22 }, (_, n) => ({ at: n, digit: String((n + 9) % 10) }))
const isDigit = (c: string) => c >= '0' && c <= '9'
const amountOf = (text: string) => Number(text.replace(/[^\d.]/g, ''))

/**
 * Where the reels start from when the amount goes from `from` to `to`: the digits of `from`, under
 * the places of `to`. Places count from the right, so 3.10 sits under the end of 23.10, and a
 * place that wasn't there starts at 0.
 */
function lined(from: string, to: string) {
  const shift = from.length - to.length
  return [...to].map((c, i) => {
    const was = from[i + shift] ?? '0'
    return isDigit(c) ? (isDigit(was) ? was : '0') : c
  })
}

interface Face {
  chars: string[]
  /** From this place on, each reel goes all the way around. */
  around: number
  /** Those reels stand on their second turn: where growing ends, and where shrinking begins. */
  second: boolean
  /** Set in place, without turning. */
  still: boolean
}

const NONE = Number.POSITIVE_INFINITY

/**
 * An amount on turning reels. On first show every digit starts at 0 and turns to its value. When
 * the amount changes, every digit from the first that differs goes once around and lands on the
 * new one, forwards for money in and backwards for money out, so it is seen to move even where a
 * digit ends up the same. Assistive tech reads the amount from the label; the reels are hidden
 * from it.
 */
export function Odometer({
  value,
  className,
  settled = false,
}: {
  value: string
  className?: string
  /** Already known to whoever is looking: show it as it is, and turn only when it changes. */
  settled?: boolean
}) {
  const [face, setFace] = useState<Face>(() => ({
    chars: lined(settled ? value : '', value),
    around: NONE,
    second: false,
    still: true,
  }))
  const shown = useRef(settled ? value : '')

  useEffect(() => {
    const from = shown.current
    const start = lined(from, value)
    const change = from === '' ? 0 : amountOf(value) - amountOf(from)
    const first = value.length === from.length ? start.findIndex((c, i) => c !== value[i]) : 0
    const around = change === 0 ? NONE : first
    setFace({ chars: start, around, second: change < 0, still: true })
    // Two frames on, the browser has painted the start position and the turn animates.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        shown.current = value
        setFace({ chars: [...value], around, second: change > 0, still: false })
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [value])

  const cells = face.chars.map((c, i) => {
    // Count positions from the right: the last digit keeps its reel when the amount grows.
    const fromRight = face.chars.length - i
    if (!isDigit(c))
      return (
        <span key={`s${fromRight}`} className="odo-sep" aria-hidden="true">
          {c}
        </span>
      )
    const around = i >= face.around
    const at = 1 + Number(c) + (around && face.second ? 10 : 0)
    return (
      <span key={fromRight} className="odo-digit" aria-hidden="true">
        <span
          className="odo-reel"
          data-around={around || undefined}
          style={
            {
              transform: `translateY(${(-at * 100) / REEL.length}%)`,
              '--odo-n': around ? Math.min(i - face.around, 6) : 0,
            } as CSSProperties
          }
        >
          {REEL.map((n) => (
            <span key={n.at}>{n.digit}</span>
          ))}
        </span>
      </span>
    )
  })

  return (
    <span
      className={className ? `odo ${className}` : 'odo'}
      data-still={face.still || undefined}
      role="img"
      aria-label={value}
    >
      {cells}
    </span>
  )
}
