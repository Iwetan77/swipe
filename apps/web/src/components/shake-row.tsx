'use client'

import type { useShake } from '@/lib/shake'
import { PhoneShake } from './icons'

/** Under the swipe: says shaking pays too, asks for it where the phone wants asking, or turns it off. */
export function ShakeRow({
  shake,
  disabled,
}: {
  shake: ReturnType<typeof useShake>
  disabled?: boolean
}) {
  if (shake.state === 'none') return null
  if (shake.state === 'on')
    return (
      <p className="shake-row" data-on>
        <PhoneShake size={22} />
        <span>Or shake to pay</span>
        <button type="button" onClick={shake.turnOff} aria-label="Turn off shake to pay">
          Turn off
        </button>
      </p>
    )
  if (shake.state === 'refused')
    return (
      <p className="shake-row" role="status">
        <PhoneShake size={22} />
        <span>Your phone is keeping shakes to itself, so swipe to pay.</span>
      </p>
    )
  return (
    <button
      type="button"
      className="shake-row"
      onClick={() => void shake.turnOn()}
      disabled={disabled}
    >
      <PhoneShake size={22} />
      <span>Shake to pay instead</span>
    </button>
  )
}
