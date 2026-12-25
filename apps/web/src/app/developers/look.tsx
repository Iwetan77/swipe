'use client'

import { Icon } from '@swipe/ui'
import { useId, useState } from 'react'
import { SwipeMark } from '@/components/swipe-mark'
import type { Appearance } from '@/lib/api'
import { brandStyle, SWIPE_COLOUR } from '@/lib/brand'
import { Snippet } from './snippet'

const COLOURS: [name: string, color: string][] = [
  ['Blue', '#1d4ed8'],
  ['Green', '#0b6e4f'],
  ['Purple', '#6b2fb3'],
  ['Red', '#c8102e'],
  ['Pink', '#f472b6'],
  ['Yellow', '#ffc93c'],
  ['Orange', SWIPE_COLOUR],
  ['Black', '#16120e'],
]
const CORNERS: [name: string, radius: number][] = [
  ['Square', 0],
  ['Soft', 12],
  ['Round', 22],
]

export type Look = Required<Appearance>
export const FIRST_LOOK: Look = { color: '#1d4ed8', theme: 'light', radius: 12 }

/** The line that goes in the developer's own code. */
export const lookCode = (l: Look) =>
  `appearance: { color: '${l.color}', theme: '${l.theme}', radius: ${l.radius} }`

/**
 * Try a look on a checkout. Nothing here is saved: the result is the line of code beside it,
 * which every payment the developer's server makes can carry.
 */
export function TryLook({ look, onChange }: { look: Look; onChange: (l: Look) => void }) {
  const id = useId()
  const [typed, setTyped] = useState(look.color)
  const wear = (color: string) => {
    setTyped(color)
    const hex = `#${color.trim().replace(/^#/, '').toLowerCase()}`
    if (/^#[0-9a-f]{6}$/.test(hex)) onChange({ ...look, color: hex })
  }

  return (
    <section className="dlook" aria-labelledby={`${id}-h`}>
      <div className="dlook-say">
        <h2 id={`${id}-h`}>Your checkout, not ours.</h2>
        <p>
          Pick your look and the whole page wears it. It’s one line in your code. Nothing to set up,
          and it can change from one payment to the next.
        </p>
        <fieldset className="dlook-colours">
          <legend>Colour</legend>
          <div>
            {COLOURS.map(([name, color]) => (
              <button
                key={color}
                type="button"
                aria-label={name}
                aria-pressed={look.color === color}
                style={{ background: color }}
                onClick={() => wear(color)}
              />
            ))}
            <input
              aria-label="Your own colour"
              value={typed}
              onChange={(e) => wear(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={7}
            />
          </div>
        </fieldset>
        <div className="dlook-rest">
          <fieldset>
            <legend>Corners</legend>
            <div className="seg">
              {CORNERS.map(([name, radius]) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={look.radius === radius}
                  onClick={() => onChange({ ...look, radius })}
                >
                  {name}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Light or dark</legend>
            <div className="seg">
              {(['light', 'dark'] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  aria-pressed={look.theme === theme}
                  onClick={() => onChange({ ...look, theme })}
                >
                  {theme === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <Snippet name="In your code" code={lookCode(look)} />
      </div>
      <Shown look={look} />
    </section>
  )
}

/** The checkout page itself, small and still. */
function Shown({ look }: { look: Look }) {
  return (
    <div
      className="dshow"
      role="img"
      aria-label="A checkout in this look"
      data-theme={look.theme}
      style={brandStyle(look)}
    >
      <div className="dshow-top">
        <span className="dshow-leave">
          <Icon name="close" size={15} /> Cancel
        </span>
        <span>
          Pay <b>Your app</b>
        </span>
        <strong>$12.50</strong>
        <span>Two meat pies</span>
      </div>
      <div className="dshow-sheet">
        <span className="dshow-way">
          <b>Dollars</b>
          <span>Naira</span>
          <span>Crypto</span>
        </span>
        <span className="dshow-swipe">
          <i>
            <Icon name="arrow" size={18} />
          </i>
          Swipe to pay $12.50
        </span>
        <span className="dshow-row">
          <Icon name="plus" size={17} />
          <span>
            <b>Add money</b>
            Keep some in, and next time just swipe
          </span>
        </span>
        <span className="dshow-by">
          Powered by <SwipeMark />
        </span>
      </div>
    </div>
  )
}
