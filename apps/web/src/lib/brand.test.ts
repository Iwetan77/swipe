import { describe, expect, it } from 'vitest'
import { asColour, brandStyle, contrast, wordsOn } from './brand'

describe('a business’s colour', () => {
  it('reads the ways people write a colour, and nothing else', () => {
    expect(asColour(' #1D4ED8 ')).toBe('#1d4ed8')
    expect(asColour('1d4')).toBe('#11dd44')
    for (const no of ['blue', '#12', '#1d4ed8;color:red', '']) expect(asColour(no)).toBeNull()
  })

  it('keeps words and buttons readable on any colour', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff']
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const colour = `#${r}${g}${b}`
          expect(contrast(colour, wordsOn(colour)), colour).toBeGreaterThan(4.3)
          const s = brandStyle(colour) as Record<string, string>
          for (const on of ['day', 'night'])
            expect(
              contrast(s[`--act-${on}`] as string, s[`--on-act-${on}`] as string),
            ).toBeGreaterThan(4.3)
          expect(contrast(s['--act-day'] as string, '#fffdf9')).toBeGreaterThan(1.3)
          expect(contrast(s['--act-night'] as string, '#2a211a')).toBeGreaterThan(1.3)
        }
  })
})
