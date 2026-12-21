import { describe, expect, it } from 'vitest'
import { acceptsStellarCharge } from '../src/protect.js'

describe('Accept-Payment', () => {
  it('takes the stellar charge when asked for it, directly or by wildcard', () => {
    expect(acceptsStellarCharge('stellar/charge')).toBe(true)
    expect(acceptsStellarCharge('tempo/charge, stellar/*;q=0.5')).toBe(true)
    expect(acceptsStellarCharge('*/*')).toBe(true)
  })

  it('does not when absent, for other methods, or opted out', () => {
    expect(acceptsStellarCharge(undefined)).toBe(false)
    expect(acceptsStellarCharge('tempo/charge')).toBe(false)
    expect(acceptsStellarCharge('stellar/channel')).toBe(false)
    expect(acceptsStellarCharge('stellar/charge;q=0, */*')).toBe(false)
  })
})
