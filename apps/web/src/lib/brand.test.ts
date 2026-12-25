import { describe, expect, it } from 'vitest'
import { boxLook, brandStyle, contrast, wordsOn } from './brand'

describe('an app’s own colour', () => {
  it('keeps words and buttons readable on any colour', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff']
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const colour = `#${r}${g}${b}`
          expect(contrast(colour, wordsOn(colour)), colour).toBeGreaterThan(4.3)
          const s = brandStyle({ color: colour }) as Record<string, string>
          for (const on of ['day', 'night'])
            expect(
              contrast(s[`--act-${on}`] as string, s[`--on-act-${on}`] as string),
            ).toBeGreaterThan(4.3)
          for (const theme of ['light', 'dark'] as const) {
            const box = boxLook({ color: colour, theme })
            expect(contrast(box.act as string, box['on-act'] as string)).toBeGreaterThan(4.3)
            expect(contrast(box.act as string, box.sheet)).toBeGreaterThan(1.3)
          }
          expect(contrast(s['--act-day'] as string, '#fffdf9')).toBeGreaterThan(1.3)
          expect(contrast(s['--act-night'] as string, '#2a211a')).toBeGreaterThan(1.3)
        }
  })
})
