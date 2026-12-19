'use client'

import { Backspace } from './icons'

/**
 * The till's keypad. Amounts are typed in cents, like a card machine: 2, 5, 0 is $2.50.
 * Physical keyboards work too (digits, Backspace).
 */
export function Keypad({ onKey }: { onKey: (k: string) => void }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'back']
  return (
    <div className="keypad">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          className="key"
          onClick={() => onKey(k)}
          aria-label={k === 'back' ? 'Delete last digit' : k}
        >
          {k === 'back' ? <Backspace size={26} /> : k}
        </button>
      ))}
    </div>
  )
}

/** Apply a key to a cents string. Max $99,999.99. */
export function pressKey(cents: string, k: string): string {
  if (k === 'back') return cents.slice(0, -1)
  const next = (cents + k).replace(/^0+/, '')
  return next.length > 7 ? cents : next
}

export const centsToAmount = (cents: string) => {
  const c = cents.padStart(3, '0')
  return `${Number(c.slice(0, -2))}.${c.slice(-2)}`
}
