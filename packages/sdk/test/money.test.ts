import { describe, expect, it } from 'vitest'
import { formatDollars, fromBaseUnits, readAmount, toBaseUnits } from '../src/money.js'

describe('money', () => {
  it('parses decimals into integer base units', () => {
    expect(toBaseUnits('12.5')).toBe(125_000_000n)
    expect(toBaseUnits('0.0000001')).toBe(1n)
    expect(toBaseUnits('1000')).toBe(10_000_000_000n)
  })

  it('rejects anything that is not a plain non-negative decimal', () => {
    for (const bad of ['-1', '1e3', '1.', '.5', '01', 'abc', '1.00000001', ''])
      expect(() => toBaseUnits(bad)).toThrow(RangeError)
  })

  it('round-trips exactly', () => {
    for (const s of ['0', '1', '12.5', '0.0000001', '99999999.9999999'])
      expect(fromBaseUnits(toBaseUnits(s))).toBe(s)
  })

  it('formats dollars with grouping and cents', () => {
    expect(formatDollars(12_345_670_000n)).toBe('$1,234.567')
    expect(formatDollars(125_000_000n)).toBe('$12.50')
    expect(formatDollars(0n)).toBe('$0.00')
    expect(formatDollars(-10_000_000n)).toBe('-$1.00')
  })
})

describe('readAmount', () => {
  it('reads amounts as people write them, and never guesses', () => {
    const read = (...a: string[]) => a.map(readAmount)
    expect(read('12.50', '$1,200.50', '1,200', '1000', '$ 5')).toEqual([
      '12.50',
      '1200.50',
      '1200',
      '1000',
      '5',
    ])
    expect(read('12,50', '1.200,00', '1,20,000', '', '-5', '5 dollars')).toEqual(
      Array(6).fill(null),
    )
  })
})
