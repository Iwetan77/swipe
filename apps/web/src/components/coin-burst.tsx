'use client'

import { useEffect, useRef, useState } from 'react'
import { clink } from '@/lib/clink'
import { Coin } from './coin'

const COUNT = 24
/** Lets the ticket's cover pull away first, so the coins come out of the PAID it uncovers. */
const AFTER_MS = 320
const GRAVITY = 2100

interface Piece {
  id: number
  size: number
}

/**
 * Money landing: coins jump out of the ticket, scatter, clink and fall off the screen. It goes off when
 * `paid` turns true while someone is watching, and never for a payment that was already there when
 * the page opened. It takes no clicks, says nothing to a screen reader (the ticket already does),
 * and keeps to the sound alone for anyone who asked for less motion.
 */
export function CoinBurst({ paid, from }: { paid: boolean; from: string }) {
  const [pieces, setPieces] = useState<Piece[]>([])
  const layer = useRef<HTMLDivElement>(null)
  const was = useRef(paid)

  useEffect(() => {
    const landed = paid && !was.current
    was.current = paid
    if (!landed) return
    clink(AFTER_MS)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setPieces(Array.from({ length: COUNT }, (_, id) => ({ id, size: 24 + ((id * 17) % 5) * 9 })))
  }, [paid])

  useEffect(() => {
    if (!pieces.length || !layer.current) return
    const ticket = document.querySelector(from)?.getBoundingClientRect()
    const x0 = ticket ? ticket.left + ticket.width / 2 : innerWidth / 2
    const y0 = ticket ? ticket.top + ticket.height / 2 : innerHeight / 2
    // Wide screens get a wider throw, so it fills the page rather than a column of it.
    const reach = Math.min(Math.max(innerWidth * 0.5, 260), 720)
    const runs = [...layer.current.children].map((el, i) => {
      const side = (i / (COUNT - 1)) * 2 - 1 + (Math.random() - 0.5) * 0.25
      const vx = side * reach
      const vy = -(760 + Math.random() * 620) * (1 - Math.abs(side) * 0.25)
      const turn = side * (240 + Math.random() * 420)
      // Long enough for the slowest coin to drop past the bottom edge.
      const seconds = (-vy + Math.sqrt(vy * vy + 2 * GRAVITY * (innerHeight - y0 + 80))) / GRAVITY
      const frames = Array.from({ length: 25 }, (_, f) => {
        const t = (f / 24) * seconds
        const x = x0 + vx * t
        const y = y0 + vy * t + (GRAVITY * t * t) / 2
        const scale = Math.min(1, 0.35 + t * 5)
        return {
          transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${turn * t}deg) scale(${scale})`,
        }
      })
      return el.animate(frames, {
        duration: seconds * 1000,
        delay: AFTER_MS + (i % 6) * 22,
        easing: 'linear',
        fill: 'both',
      })
    })
    let gone = false
    Promise.all(runs.map((r) => r.finished)).then(
      () => !gone && setPieces([]),
      () => {},
    )
    return () => {
      gone = true
      for (const r of runs) r.cancel()
    }
  }, [pieces, from])

  if (!pieces.length) return null
  return (
    <div className="coin-burst" ref={layer} aria-hidden="true">
      {pieces.map((p) => (
        <span key={p.id}>
          <Coin size={p.size} />
        </span>
      ))}
    </div>
  )
}
