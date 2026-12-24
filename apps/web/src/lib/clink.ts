/*
 * The sound of money landing: two bright notes, then coins falling on each other. It is made here
 * from sine waves, so there is no file to load and it can play the moment it is needed.
 *
 * Browsers let a page make a sound only once someone has touched it, so the first touch wakes the
 * sound up. Where that hasn't happened, or the phone is on silent, the coins fall quietly.
 */

let ctx: AudioContext | null = null

const TOUCHES = ['pointerup', 'touchend', 'click', 'keydown'] as const

function wake() {
  try {
    ctx ??= new AudioContext()
    // Stays listening: a call or a Face ID sheet can put it back to sleep.
    if (ctx.state !== 'running') void ctx.resume().catch(() => {})
  } catch {
    // No sound on this device. Nothing else depends on it.
  }
}

if (typeof document !== 'undefined')
  for (const t of TOUCHES) document.addEventListener(t, wake, { capture: true, passive: true })

/** A coin rings at several pitches at once that don't line up, the high ones dying first. */
const RING = [
  [1, 1],
  [2.76, 0.45],
  [5.4, 0.2],
] as const

function ring(to: AudioNode, at: number, pitch: number, loud: number, length: number) {
  const c = to.context
  for (const [ratio, share] of RING) {
    const tone = c.createOscillator()
    const level = c.createGain()
    tone.frequency.value = pitch * ratio
    level.gain.setValueAtTime(0, at)
    level.gain.linearRampToValueAtTime(loud * share, at + 0.003)
    level.gain.exponentialRampToValueAtTime(0.0001, at + length / Math.sqrt(ratio))
    tone.connect(level).connect(to)
    tone.start(at)
    tone.stop(at + length)
  }
}

/** The whole sound, starting at `at` on this context's clock. */
export function playClink(c: BaseAudioContext, at: number) {
  const out = c.createGain()
  out.gain.value = 1
  out.connect(c.destination)
  ring(out, at, 1175, 0.34, 0.35)
  ring(out, at + 0.09, 1760, 0.4, 0.75)
  // Then the scatter: quick at first, thinning out and fading as they settle.
  let t = at + 0.3
  for (let i = 0; i < 11; i++) {
    ring(out, t, 1900 + Math.random() * 1500, 0.26 * (1 - i / 14), 0.16 + Math.random() * 0.14)
    t += 0.045 + i * 0.011 + Math.random() * 0.04
  }
}

/** Play it in `delayMs`, if this page may make a sound. */
export function clink(delayMs: number) {
  const c = ctx
  if (!c) return
  const due = performance.now() + delayMs
  const play = () => {
    // Late by more than a moment, it would be a sound about nothing.
    const wait = due - performance.now()
    if (wait > -1500) playClink(c, c.currentTime + Math.max(0, wait) / 1000)
  }
  if (c.state === 'running') play()
  else c.resume().then(play, () => {})
}
