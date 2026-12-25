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

/** How hard a push counts, in m/s² without gravity. Walking is 3 to 5; a shake is 15 and up. */
const HARD = 12
/** Pushes one way then the other that make a shake: about half a second of it. */
const NEEDED = 5
/** A pause longer than this and it starts again from nothing. */
const GAP_MS = 700

/** Counts pushes that reverse on each other. Says how far along the shake is, from 0 to 1. */
export function shakeCounter() {
  let last: Push | null = null
  let count = 0
  let at = 0
  return (a: Push, now: number): number => {
    if (count && now - at > GAP_MS) {
      count = 0
      last = null
    }
    // Still the same push while it points the same way: a phone reports one many times over.
    const turned = !last || a.x * last.x + a.y * last.y + a.z * last.z < 0
    if (Math.hypot(a.x, a.y, a.z) >= HARD && turned) {
      count++
      at = now
      last = a
    }
    // One knock, like putting the phone down, is not the start of anything.
    return count < 2 ? 0 : Math.min(1, count / NEEDED)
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
  const [progress, setProgress] = useState(0)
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
    if (state !== 'on' || !live) {
      setProgress(0)
      return
    }
    const feel = movement()
    const count = shakeCounter()
    // The hand is often still moving when the page opens or the face check closes.
    const from = performance.now() + 1000
    let done = false
    let still: ReturnType<typeof setTimeout> | undefined
    const moved = (e: DeviceMotionEvent) => {
      const now = performance.now()
      const push = feel(e)
      if (!push || done || now < from || document.visibilityState !== 'visible') return
      const p = count(push, now)
      setProgress(p)
      clearTimeout(still)
      if (p > 0) still = setTimeout(() => setProgress(0), GAP_MS)
      if (p < 1) return
      done = true
      navigator.vibrate?.(60)
      act.current()
    }
    window.addEventListener('devicemotion', moved)
    return () => {
      clearTimeout(still)
      window.removeEventListener('devicemotion', moved)
    }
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

  return { state, progress, turnOn, turnOff }
}
