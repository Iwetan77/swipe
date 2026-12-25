'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * Shaking the phone as another way to say "pay". It only does what a finished swipe does: the
 * phone still asks for a face or fingerprint, so a shake by accident can't move money.
 *
 * iPhones let a page feel movement only after the person has tapped to allow it. Other phones
 * just send it, and a computer has nothing to send, so nothing is offered there.
 */

export interface Push {
  x: number
  y: number
  z: number
}

/** How hard a push has to get, in m/s² without gravity. Walking is 3 to 5; a shake is 15 and up. */
const HARD = 12
/** Where a push is taken to begin and end. */
const SOFT = 7
/** How long a push lasts when a hand makes it. A knock on a table is over sooner. */
const FIRM_MS = 30
/** The push back has to follow this soon, or the two are not one shake. */
const TURN_MS = 350
/** Readings further apart than this belong to different pushes. */
const APART_MS = 80

interface Held {
  way: Push
  from: number
  to: number
  peak: number
}
const against = (a: Push, b: Push) => a.x * b.x + a.y * b.y + a.z * b.z < 0
const firm = (h: Held) => h.peak >= HARD && h.to - h.from >= FIRM_MS

/** Says yes at one shake: a firm push one way, then a firm push back. */
export function oneShake() {
  let push: Held | null = null
  let before: Held | null = null
  return (a: Push, now: number): boolean => {
    const force = Math.hypot(a.x, a.y, a.z)
    if (force < SOFT) return false
    if (push && now - push.to <= APART_MS && !against(a, push.way)) {
      push.to = now
      push.peak = Math.max(push.peak, force)
    } else {
      if (push && firm(push)) before = push
      push = { way: a, from: now, to: now, peak: force }
    }
    return (
      firm(push) &&
      before !== null &&
      against(push.way, before.way) &&
      push.from - before.to <= TURN_MS
    )
  }
}

type Asks = { requestPermission?: () => Promise<'granted' | 'denied'> }

/** `none`: this device can't. `ask`: it needs a tap first. `on`: it is listening. */
export type Shaking = 'none' | 'ask' | 'on' | 'refused'

const KEY = 'swipe.shake'
const remembered = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
const remember = (v: 'on' | 'off') => {
  try {
    localStorage.setItem(KEY, v)
  } catch {
    // Private browsing: it is asked again next time.
  }
}

/** Movement without gravity. Some phones only report the two together, so gravity is taken out. */
function movement() {
  const pull = { x: 0, y: 0, z: 0 }
  let settled = false
  return (e: DeviceMotionEvent): Push | null => {
    const a = e.acceleration
    if (a && a.x !== null && a.y !== null && a.z !== null) return { x: a.x, y: a.y, z: a.z }
    const g = e.accelerationIncludingGravity
    if (!g || g.x === null || g.y === null || g.z === null) return null
    const keep = settled ? 0.9 : 0
    settled = true
    pull.x = pull.x * keep + g.x * (1 - keep)
    pull.y = pull.y * keep + g.y * (1 - keep)
    pull.z = pull.z * keep + g.z * (1 - keep)
    return { x: g.x - pull.x, y: g.y - pull.y, z: g.z - pull.z }
  }
}

/** Calls `onShake` once per shake while `live`. */
export function useShake(live: boolean, onShake: () => void) {
  const [state, setState] = useState<Shaking>('none')
  /** Movement arrives without asking, so there is nothing to ask for. */
  const felt = useRef(false)
  const act = useRef(onShake)
  act.current = onShake

  useEffect(() => {
    if (!('DeviceMotionEvent' in window) || !matchMedia('(pointer: coarse)').matches) return
    // Offered once the phone has really reported a movement; without a sensor it never does.
    const feel = movement()
    const first = (e: DeviceMotionEvent) => {
      if (!feel(e)) return
      felt.current = true
      clearTimeout(quiet)
      window.removeEventListener('devicemotion', first)
      setState(remembered() === 'off' ? 'ask' : 'on')
    }
    // Several browsers can be asked, but only one that stays silent needs to be.
    const allow = (DeviceMotionEvent as unknown as Asks).requestPermission
    const quiet = setTimeout(() => {
      if (!allow) return
      setState((s) => (s === 'none' ? 'ask' : s))
      // Said yes before: it answers straight away, or refuses without a tap and is asked again.
      if (remembered() === 'on')
        allow.call(DeviceMotionEvent).then(
          (a) => a === 'granted' && setState('on'),
          () => {},
        )
    }, 600)
    window.addEventListener('devicemotion', first)
    return () => {
      clearTimeout(quiet)
      window.removeEventListener('devicemotion', first)
    }
  }, [])

  useEffect(() => {
    if (state !== 'on' || !live) return
    const feel = movement()
    const shaken = oneShake()
    // The hand is often still moving when the page opens or the face check closes.
    const from = performance.now() + 500
    let done = false
    const moved = (e: DeviceMotionEvent) => {
      const now = performance.now()
      const push = feel(e)
      if (!push || done || now < from || document.visibilityState !== 'visible') return
      if (!shaken(push, now)) return
      done = true
      navigator.vibrate?.(60)
      act.current()
    }
    window.addEventListener('devicemotion', moved)
    return () => window.removeEventListener('devicemotion', moved)
  }, [state, live])

  /** From a tap: the only moment an iPhone will ask. */
  const turnOn = useCallback(async () => {
    const allow = (DeviceMotionEvent as unknown as Asks).requestPermission
    const answer =
      allow && !felt.current
        ? await allow.call(DeviceMotionEvent).catch(() => 'denied' as const)
        : 'granted'
    if (answer === 'granted') remember('on')
    setState(answer === 'granted' ? 'on' : 'refused')
  }, [])
  const turnOff = useCallback(() => {
    remember('off')
    setState('ask')
  }, [])

  return { state, turnOn, turnOff }
}
