'use client'

import { Fragment, useEffect } from 'react'

/** How far apart things that come into view together set off. */
const STEP_MS = 80
/** Longer than any entrance, so its styles are gone before anyone hovers or drags. */
const DONE_MS = 2600

/**
 * Sets off the landing page's entrances as each part is scrolled to, once. The page is drawn whole
 * by the server; only what is still below the screen is held back, and only once this script runs.
 * So nothing flashes, and nothing stays hidden without the script or for a visitor who asked for
 * less motion.
 */
export function Reveals() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timers: number[] = []
    const show = (els: HTMLElement[]) => {
      els.forEach((el, i) => {
        el.style.setProperty('--d', `${i * STEP_MS}ms`)
        el.removeAttribute('data-wait')
        el.setAttribute('data-seen', '')
        timers.push(
          window.setTimeout(() => {
            el.removeAttribute('data-seen')
            el.style.removeProperty('--d')
          }, DONE_MS),
        )
      })
    }
    const watch = (rootMargin: string) =>
      new IntersectionObserver(
        (entries, io) => {
          const now = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
          for (const el of now) io.unobserve(el)
          show(now)
        },
        { rootMargin },
      )
    // A little way up the screen, so the entrance is seen. The footer can't scroll that far.
    const inPage = watch('0px 0px -14% 0px')
    const inFoot = watch('0px')
    const held: HTMLElement[] = []
    for (const el of document.querySelectorAll<HTMLElement>('.home [data-reveal]')) {
      if (el.getBoundingClientRect().top < innerHeight) continue
      el.setAttribute('data-wait', '')
      held.push(el)
      ;(el.closest('footer') ? inFoot : inPage).observe(el)
    }
    return () => {
      inPage.disconnect()
      inFoot.disconnect()
      for (const t of timers) clearTimeout(t)
      for (const el of held) {
        el.removeAttribute('data-wait')
        el.removeAttribute('data-seen')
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
