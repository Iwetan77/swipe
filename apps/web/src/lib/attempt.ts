import { useCallback, useRef } from 'react'

/**
 * The Idempotency-Key for a form. It changes only when what is asked for does, so a double tap, or
 * trying again after a lost answer, makes one thing and not two. Call `done` once it's made.
 */
export function useAttempt() {
  const last = useRef({ asked: '', key: '' })
  const keyFor = useCallback((body: unknown) => {
    const asked = JSON.stringify(body)
    if (last.current.asked !== asked) last.current = { asked, key: crypto.randomUUID() }
    return last.current.key
  }, [])
  const done = useCallback(() => {
    last.current = { asked: '', key: '' }
  }, [])
  return { keyFor, done }
}
