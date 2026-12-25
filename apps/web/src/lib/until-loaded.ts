import { useEffect } from 'react'
import { SwipeApiError } from './api'

/**
 * Load something a page can't do without, asking again every few seconds until it answers: one
 * dropped request on a phone must not leave the page stuck, or forget what was started. `gone` is
 * only for "there is no such thing". Returns a way to stop.
 */
export function untilLoaded<T>(
  load: () => Promise<T>,
  loaded: (value: T) => void,
  gone: () => void,
  every = 3000,
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = () =>
    load().then(
      (value) => {
        if (!stopped) loaded(value)
      },
      (err) => {
        if (stopped) return
        if (err instanceof SwipeApiError && err.status === 404) gone()
        else timer = setTimeout(ask, every)
      },
    )
  void ask()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

/** While a page still has nothing to show, load again every few seconds. */
export function useKeepAsking(load: () => unknown, waiting: boolean, every = 3000) {
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(load, every)
    return () => clearInterval(t)
  }, [load, waiting, every])
}
