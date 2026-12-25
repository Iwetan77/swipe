import type { CSSProperties } from 'react'
import type { Appearance } from './api'

/** What checkout wears when the app that opened it asks for no colour of its own. */
export const SWIPE_COLOUR = '#ff5b14'

const INK = '#16120e'
const PAPER = '#fffdf9'
/** The sheet in dark mode. */
const NIGHT = '#2a211a'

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

/** A checkout in an app's own look. Any colour the app asks for stays readable. */
export function brandStyle({ color = SWIPE_COLOUR, radius = 12 }: Appearance) {
  const day = seenOn(PAPER, color, INK)
  const night = seenOn(NIGHT, color, PAPER)
  return {
    '--brand': color,
    '--on-brand': wordsOn(color),
    '--act-day': day,
    '--on-act-day': wordsOn(day),
    '--act-night': night,
    '--on-act-night': wordsOn(night),
    '--round': `${radius}px`,
  } as CSSProperties
}

/** The same look for the box swipe.js shows over the app's own page. */
export function boxLook(look: Appearance) {
  const s = brandStyle(look) as Record<string, string>
  const dark = look.theme === 'dark'
  return {
    sheet: dark ? NIGHT : '#ffffff',
    words: dark ? '#fff3e2' : INK,
    act: s[dark ? '--act-night' : '--act-day'],
    'on-act': s[dark ? '--on-act-night' : '--on-act-day'],
    round: s['--round'],
  }
}
