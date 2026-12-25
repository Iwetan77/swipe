'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Coin } from './coin'
import { ArrowRight, Check } from './icons'

/*
 * Swipe to pay. While the finger is down, the thumb IS the finger (direct transform writes, no
 * React state per move); the cover to its left pulls back as it goes. On release, a spring
 * seeded with the release velocity either carries it home (commit) or snaps it back. Commits on
 * distance (60% of the track) or on a quick flick past a quarter. Keyboard: the thumb is a
 * button; Enter or Space pays. A pointer tap without a drag does nothing, so nobody pays by
 * brushing the screen.
 */

type Phase = 'idle' | 'busy' | 'done'

export function SwipeToPay(props: {
  label: string
  busyLabel: string
  doneLabel: string
  phase: Phase
  disabled?: boolean
  onCommit: () => void
  /** Under the cover while dragging. Defaults to paying. */
  hint?: string
  /** What Enter does, for screen readers ("pay", "freeze this key"). */
  verb?: string
  /** How far along another way of saying yes is (a shake), 0 to 1: the thumb moves with it. */
  push?: number
  /** `ink` for actions that stop something (freeze), instead of tangerine. */
  tone?: 'ink'
}) {
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLButtonElement>(null)
  const foil = useRef<HTMLDivElement>(null)
  const x = useRef(0)
  const anim = useRef<number | null>(null)
  /** Where the spring is heading, and whether a finger has the thumb. */
  const goal = useRef(0)
  const held = useRef(false)
  const { phase, onCommit } = props
  // The page arrives drawn by the server before its script runs; until then the thumb can't be
  // dragged, so it says so (dimmed, and data-ready absent) instead of ignoring the finger.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const live = ready && phase === 'idle' && !props.disabled

  const max = useCallback(() => {
    const t = track.current
    const th = thumb.current
    return t && th ? t.clientWidth - th.offsetWidth - 8 : 0
  }, [])

  const paint = useCallback((v: number) => {
    x.current = v
    if (thumb.current) thumb.current.style.transform = `translate3d(${v}px,0,0)`
    if (foil.current) {
      // The cover's cut edge stays hidden behind the middle of the thumb.
      const cut = v <= 0 ? 0 : Math.min(v * 4, v + 32)
      foil.current.style.clipPath = `inset(0 0 0 ${cut}px)`
    }
  }, [])

  /** A damped spring from the current x to `to`, starting at `v0` px/ms. Interruptible. */
  const springTo = useCallback(
    (to: number, v0: number, done?: () => void) => {
      if (anim.current) cancelAnimationFrame(anim.current)
      goal.current = to
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        paint(to)
        done?.()
        return
      }
      const k = 0.0009 // stiffness, per ms²
      const c = 0.055 // damping, per ms
      let v = v0
      let last = performance.now()
      const step = (now: number) => {
        const dt = Math.min(32, now - last)
        last = now
        const a = -k * (x.current - to) - c * v
        v += a * dt
        const next = x.current + v * dt
        if (Math.abs(next - to) < 0.5 && Math.abs(v) < 0.02) {
          paint(to)
          anim.current = null
          done?.()
          return
        }
        paint(next)
        anim.current = requestAnimationFrame(step)
      }
      anim.current = requestAnimationFrame(step)
    },
    [paint],
  )

  // Busy or done: park the thumb at the end. Back to idle (an error): spring home.
  useEffect(() => {
    if (phase === 'idle') springTo(0, 0)
    else {
      // A spring still on its way to somewhere else would pull the thumb back off the end.
      if (anim.current && goal.current < max()) cancelAnimationFrame(anim.current)
      paint(max())
    }
  }, [phase, max, paint, springTo])

  // A finger on the thumb always wins over the shake.
  const push = props.push ?? 0
  useEffect(() => {
    if (live && !held.current) springTo(push * max() * 0.8, 0)
  }, [push, live, max, springTo])

  useEffect(
    () => () => {
      if (anim.current) cancelAnimationFrame(anim.current)
    },
    [],
  )

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!live) return
    e.currentTarget.setPointerCapture(e.pointerId)
    held.current = true
    if (anim.current) cancelAnimationFrame(anim.current)
    const startX = e.clientX - x.current
    const m = max()
    let samples: { t: number; x: number }[] = [{ t: e.timeStamp, x: x.current }]
    const move = (ev: PointerEvent) => {
      let v = ev.clientX - startX
      // Rubber band past either end: a fraction of the distance, never a dead stop.
      if (v < 0) v *= 0.2
      if (v > m) v = m + (v - m) * 0.2
      paint(v)
      samples.push({ t: ev.timeStamp, x: v })
      samples = samples.filter((s) => ev.timeStamp - s.t < 80)
    }
    const up = (ev: PointerEvent) => {
      held.current = false
      thumb.current?.removeEventListener('pointermove', move)
      thumb.current?.removeEventListener('pointerup', up)
      thumb.current?.removeEventListener('pointercancel', up)
      const first = samples[0]
      const dt = first ? ev.timeStamp - first.t : 0
      const vel = first && dt > 0 ? (x.current - first.x) / dt : 0
      const commit =
        ev.type === 'pointerup' && (x.current > m * 0.6 || (vel > 0.6 && x.current > m * 0.25))
      // The payment starts the moment the finger lets go past the line. The spring only finishes
      // the picture; it never gates the payment (a page in the background gets few frames).
      if (commit) {
        springTo(m, Math.max(vel, 0))
        onCommit()
      } else springTo(0, Math.min(vel, 0))
    }
    thumb.current?.addEventListener('pointermove', move)
    thumb.current?.addEventListener('pointerup', up)
    thumb.current?.addEventListener('pointercancel', up)
  }

  const onClick = (e: React.MouseEvent) => {
    // detail 0: keyboard or assistive tech. A real tap does not pay; the swipe does.
    if (e.detail === 0 && live) {
      springTo(max(), 0)
      onCommit()
    }
  }

  return (
    <div
      className="swipe"
      ref={track}
      data-phase={phase}
      data-ready={ready || undefined}
      data-disabled={!live || undefined}
      data-tone={props.tone}
    >
      <div className="swipe-under" aria-live="polite">
        {phase === 'busy' ? (
          <span>{props.busyLabel}</span>
        ) : phase === 'done' ? (
          <span>{props.doneLabel}</span>
        ) : (
          <span>{props.hint ?? 'Let go to pay'}</span>
        )}
      </div>
      <div className="swipe-foil foil-texture" ref={foil} aria-hidden="true">
        <span>{props.label}</span>
      </div>
      <button
        type="button"
        className="swipe-thumb"
        ref={thumb}
        onPointerDown={onPointerDown}
        onClick={onClick}
        aria-label={`${props.label}. Press Enter to ${props.verb ?? 'pay'}.`}
        aria-disabled={!live}
      >
        {phase === 'done' ? (
          <Check size={24} />
        ) : phase === 'busy' ? (
          <Coin className="swipe-coin" size={40} />
        ) : (
          <ArrowRight size={24} />
        )}
      </button>
    </div>
  )
}
