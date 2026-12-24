import type { CSSProperties } from 'react'

/** What customers see before a business picks a colour. */
export const SWIPE_COLOUR = '#ff5b14'

const INK = '#16120e'
const PAPER = '#fffdf9'
/** The sheet in dark mode. */
const NIGHT = '#2a211a'

/** `#1D4ED8`, `1d4ed8` or `#14d` as `#rrggbb`; null when it isn't a colour. */
export function asColour(typed: string): string | null {
  const hex = typed.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  if (/^[0-9a-f]{3}$/.test(hex)) return `#${[...hex].map((c) => c + c).join('')}`
  return null
}

function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** How far apart two colours are to read, from 1 (the same) to 21. */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Ink or paper, whichever reads better on this colour. */
export const wordsOn = (colour: string) =>
  contrast(colour, INK) >= contrast(colour, PAPER) ? INK : PAPER

/** The colour itself for buttons, unless it would vanish into the sheet they sit on. */
const seenOn = (sheet: string, colour: string, instead: string) =>
  contrast(colour, sheet) >= 1.35 ? colour : instead

/** The colours a checkout is drawn in. Any colour a business picks stays readable. */
export function brandStyle(picked: string | null | undefined) {
  const brand = (picked && asColour(picked)) || SWIPE_COLOUR
  const day = seenOn(PAPER, brand, INK)
  const night = seenOn(NIGHT, brand, PAPER)
  return {
    '--brand': brand,
    '--on-brand': wordsOn(brand),
    '--act-day': day,
    '--on-act-day': wordsOn(day),
    '--act-night': night,
    '--on-act-night': wordsOn(night),
  } as CSSProperties
}
