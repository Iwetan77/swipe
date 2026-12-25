import { describe, expect, it } from 'vitest'
import { typedAmount } from '../src/lib/format'

describe('typedAmount', () => {
  it.each([
    ['12.50', '12.50'],
    ['12,50', '12.50'],
    ['12,', '12.'],
    ['0,5', '0.5'],
    ['$1,250', '1250'],
    ['1,250.50', '1250.50'],
    ['1.200,50', '1200.50'],
    ['1.250', '1.250'],
    ['12.5.', '12.5'],
    ['1,2,', '1.2'],
    ['1.200.300', '1200300'],
    ['.5', '.5'],
    ['abc', ''],
  ])('reads %s as %s', (typed, amount) => {
    expect(typedAmount(typed)).toBe(amount)
  })

  it('never multiplies an amount typed one key at a time on a comma keypad', () => {
    let box = ''
    for (const key of '12,50') box = typedAmount(box + key)
    expect(box).toBe('12.50')
  })
})
