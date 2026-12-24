'use client'

import { Fragment, useEffect } from 'react'

/** How far apart things that come into view together set off. */
const STEP_MS = 80
/** Longer than any entrance, so its styles are gone before anyone hovers or drags. */
const DONE_MS = 2600

/**
 * Sets off the landing page's entrances as each part is scrolled to, whichever way the page is
 * going: up from below on the way down, down from above on the way back. A part is put back to
 * its start only once it has left the screen. The page is drawn whole by the server, and only
 * what is off the screen is held back, once this script runs. So nothing flashes, and nothing
 * stays hidden without the script or for a visitor who asked for less motion.
 */
export function Reveals() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const parts = [...document.querySelectorAll<HTMLElement>('.home [data-reveal]')]
    const timers = new Map<HTMLElement, number>()
    const settle = (el: HTMLElement) => {
      clearTimeout(timers.get(el))
      el.removeAttribute('data-seen')
      el.style.removeProperty('--d')
    }
    const above = (el: HTMLElement) => {
      const at = el.getBoundingClientRect()
      return at.top + at.bottom < innerHeight
    }
    // Held a little further out on the side it left by, so holding it can't bring it back in.
    const hold = (el: HTMLElement) => {
      settle(el)
      el.style.setProperty('--from', above(el) ? '-1' : '1')
      el.setAttribute('data-wait', '')
    }
    const show = (els: HTMLElement[]) => {
      const waiting = els.filter((el) => el.hasAttribute('data-wait'))
      const down = waiting.filter((el) => !above(el))
      // Coming back up, the lowest is met first.
      const up = waiting.filter(above).reverse()
      for (const [group, from] of [
        [down, 1],
        [up, -1],
      ] as const)
        group.forEach((el, i) => {
          el.style.setProperty('--from', String(from))
          el.style.setProperty('--d', `${i * STEP_MS}ms`)
        })
      // The start position is drawn on the right side before anything sets off.
      void document.body.offsetHeight
      for (const el of waiting) {
        el.removeAttribute('data-wait')
        el.setAttribute('data-seen', '')
        timers.set(
          el,
          window.setTimeout(() => settle(el), DONE_MS),
        )
      }
    }
    const arriving = (rootMargin: string) =>
      new IntersectionObserver(
        (entries) =>
          show(entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)),
        { rootMargin },
      )
    // A little way into the screen, so the entrance is seen. The footer can't scroll that far.
    const inPage = arriving('-8% 0px -14% 0px')
    const inFoot = arriving('0px')
    const gone = new IntersectionObserver((entries) => {
      for (const e of entries) if (!e.isIntersecting) hold(e.target as HTMLElement)
    })
    for (const el of parts) {
      if (el.getBoundingClientRect().top >= innerHeight) hold(el)
      gone.observe(el)
      ;(el.closest('footer') ? inFoot : inPage).observe(el)
    }
    // Reached with the keyboard, a part shows at once, wherever it is on the screen.
    const reached = (e: FocusEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-wait]')
      if (el) show([el])
    }
    document.addEventListener('focusin', reached)
    return () => {
      document.removeEventListener('focusin', reached)
      for (const io of [inPage, inFoot, gone]) io.disconnect()
      for (const el of parts) {
        settle(el)
        el.removeAttribute('data-wait')
      }
    }
  }, [])
  return null
}

/** A headline whose words rise into place one after another. */
export function Headline({ children }: { children: string }) {
  return (
    <h2 data-reveal="words">
      {children.split(' ').map((word, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a headline's words never move
        <Fragment key={i}>
          {i ? ' ' : ''}
          <span className="w">
            <span style={{ '--i': i } as React.CSSProperties}>{word}</span>
          </span>
        </Fragment>
      ))}
    </h2>
  )
}
