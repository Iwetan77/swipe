/*
 * A phone won't ask for a face or fingerprint while something else holds its attention: a call,
 * a notification pulled down, another app sliding over. The browser refuses at once, so Swipe
 * waits for the person to come back to the page and asks again.
 */

const WAIT_MS = 45_000

/** The phone never came back to the page, so nobody was asked. Nothing was signed. */
export class NotLooking extends Error {
  constructor() {
    super(
      'Your phone was busy with something else, like a call, so it couldn’t check it’s you. Nothing was sent. Try again.',
    )
    this.name = 'NotLooking'
  }
}

const unfocused = (err: unknown) =>
  /not focused|not have focus/i.test((err as Error)?.message ?? '')

function backOnPage(): Promise<void> {
  return new Promise((resolve, reject) => {
    const began = Date.now()
    window.focus()
    const t = setInterval(() => {
      const back = document.hasFocus() && document.visibilityState === 'visible'
      if (!back && Date.now() - began < WAIT_MS) return
      clearInterval(t)
      back ? resolve() : reject(new NotLooking())
    }, 250)
  })
}

async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask()
    } catch (err) {
      if (!unfocused(err)) throw err
      if (attempt === 4) throw new NotLooking()
      await backOnPage()
      // The page can say it's back a moment before the phone agrees.
      await new Promise((r) => setTimeout(r, 300 * attempt))
    }
  }
}

let done = false

/** Make this page's passkey requests wait for the person instead of failing. Safe to call twice. */
export function patientPasskeys() {
  if (done || typeof navigator === 'undefined' || !navigator.credentials) return
  done = true
  const c = navigator.credentials
  const get = c.get.bind(c)
  const create = c.create.bind(c)
  c.get = (options) => patiently(() => get(options))
  c.create = (options) => patiently(() => create(options))
}
