'use client'

import { useEffect, useState } from 'react'

const REEL = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']
const isDigit = (c: string) => c >= '0' && c <= '9'

/** Every digit of `text` turned to 0, keeping separators: where the reels start from. */
const zeroed = (text: string) => [...text].map((c) => (isDigit(c) ? '0' : c)).join('')

/**
 * An amount on turning reels. On first show every digit starts at 0 and turns to its value;
 * when the amount changes, each digit turns from where it was. Assistive tech reads the amount
 * from the label; the reels are hidden from it.
 */
export function Odometer({ value, className }: { value: string; className?: string }) {
  const [face, setFace] = useState(() => zeroed(value))

  // One frame later, so the browser has painted the start position and the turn animates.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setFace(value))
    return () => cancelAnimationFrame(frame)
  }, [value])

  const chars = [...face]
  const cells = chars.map((c, i) => {
    // Count positions from the right: the last digit keeps its reel when the amount grows.
    const fromRight = chars.length - i
    if (!isDigit(c))
      return (
        <span key={`s${fromRight}`} className="odo-sep" aria-hidden="true">
          {c}
        </span>
      )
    const shift = `translateY(${-Number(c) * 10}%)`
    return (
      <span key={fromRight} className="odo-digit" aria-hidden="true">
        <span className="odo-reel" style={{ transform: shift }}>
          {REEL.map((n) => (
            <span key={n}>{n}</span>
          ))}
        </span>
      </span>
    )
  })

  return (
    <span className={className ? `odo ${className}` : 'odo'} role="img" aria-label={value}>
      {cells}
    </span>
  )
}
