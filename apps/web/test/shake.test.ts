import { describe, expect, it } from 'vitest'
import { oneShake, type Push } from '../src/lib/shake.js'

const along = (x: number): Push => ({ x, y: 0, z: 0 })
/** What a phone reports 60 times a second while it moves back and forth. When it said yes, or null. */
const sway = (peak: number, perSecond: number, ms: number, every = 16) => {
  const shaken = oneShake()
  for (let t = 0; t <= ms; t += every)
    if (shaken(along(peak * Math.sin((2 * Math.PI * perSecond * t) / 1000)), t)) return t
  return null
}

describe('feeling a shake', () => {
  it('takes one: there and back', () => {
    for (const perSecond of [2, 3, 4, 5, 6])
      for (const peak of [18, 25, 40])
        expect(sway(peak, perSecond, 1000 / perSecond), `${peak} at ${perSecond}`).not.toBeNull()
    expect(sway(25, 4, 250)).toBeLessThan(200)
  })

  it('feels it on a phone that reports less often', () => {
    expect(sway(25, 3, 334, 33)).not.toBeNull()
  })

  it('is not set off by walking, or by carrying the phone about', () => {
    expect(sway(5, 2, 10_000)).toBeNull()
    expect(sway(10, 3, 10_000)).toBeNull()
  })

  it('wants the push back: one way only is not a shake', () => {
    const shaken = oneShake()
    for (let t = 0; t < 400; t += 16) expect(shaken(along(30), t)).toBe(false)
  })

  it('takes a knock on the table for a knock', () => {
    // Hard and rattling, but each way is over in a reading or two.
    const shaken = oneShake()
    const knock = [60, 45, -40, -30, 25, -18, 14, -12]
    for (const [i, x] of knock.entries()) expect(shaken(along(x), i * 16)).toBe(false)
  })

  it('does not join two pushes a while apart', () => {
    const shaken = oneShake()
    for (const [way, from] of [
      [30, 0],
      [-30, 900],
    ] as const)
      for (let t = 0; t < 100; t += 16) expect(shaken(along(way), from + t)).toBe(false)
  })
})
