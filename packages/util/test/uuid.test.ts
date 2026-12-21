import { describe, expect, it } from 'vitest'
import { uuidv7 } from '../src/uuid.js'

describe('uuidv7', () => {
  it('is a version 7, RFC 9562 variant UUID', () => {
    for (let i = 0; i < 100; i++)
      expect(uuidv7()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      )
  })

  it('carries the time in its first 48 bits', () => {
    const ms = Date.UTC(2026, 11, 21, 12, 0, 0, 123)
    const id = uuidv7(ms)
    expect(Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16)).toBe(ms)
  })

  it('sorts by time', () => {
    const ids = [3, 1, 2].map((s) => uuidv7(Date.UTC(2026, 0, 1, 0, 0, s)))
    expect([...ids].sort()).toEqual([ids[1], ids[2], ids[0]])
  })

  it('does not repeat', () => {
    const ms = Date.now()
    expect(new Set(Array.from({ length: 1000 }, () => uuidv7(ms))).size).toBe(1000)
  })
})
