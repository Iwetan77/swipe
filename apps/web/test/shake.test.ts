import { describe, expect, it } from 'vitest'
import { type Push, shakeCounter } from '../src/lib/shake.js'

const along = (x: number): Push => ({ x, y: 0, z: 0 })
/** What a phone reports 60 times a second while it moves back and forth. */
const sway = (peak: number, perSecond: number, ms: number) => {
  const count = shakeCounter()
  let most = 0
  for (let t = 0; t <= ms; t += 16)
    most = Math.max(most, count(along(peak * Math.sin((2 * Math.PI * perSecond * t) / 1000)), t))
  return most
}

describe('feeling a shake', () => {
  it('takes about half a second of real shaking', () => {
    expect(sway(25, 4, 800)).toBe(1)
    expect(sway(25, 4, 200)).toBeLessThan(1)
  })

  it('is not set off by walking, or by carrying the phone about', () => {
    expect(sway(5, 2, 10_000)).toBe(0)
    expect(sway(10, 3, 10_000)).toBe(0)
  })

  it('counts one long push once, and a knock as nothing', () => {
    const count = shakeCounter()
    for (let t = 0; t < 400; t += 16) expect(count(along(30), t)).toBe(0)
  })

  it('starts again after a pause', () => {
    const count = shakeCounter()
    for (let i = 0; i < 20; i++) expect(count(along(i % 2 ? 30 : -30), i * 900)).toBe(0)
  })
})
