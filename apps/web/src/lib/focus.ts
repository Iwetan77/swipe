/*
 * A phone won't ask for a face or fingerprint while something else holds its attention: a call,
 * a notification pulled down, another app sliding over. An iPhone also refuses on a page nobody
 * has touched yet, which is how a page opened from a chat and then shaken begins. The browser
 * refuses at once, so Swipe waits for the person to come back or touch the page, and asks again.
 *
 * Browsers give one answer, "not allowed", both when someone closes the check and when the phone
 * never showed it. How fast the answer came tells them apart, and each gets its own words.
 */

const WAIT_MS = 45_000
/** Nobody can read a prompt and close it this fast: the phone said no by itself. */
const TOO_FAST_MS = 500

/** The check didn't happen, so nothing was signed and nothing moved. Its message is for people. */
export class NotChecked extends Error {
  constructor(readonly why: 'busy' | 'closed' | 'never-asked') {
    super(
      {
        busy: 'Your phone was busy with something else, like a call, so it couldn’t check it’s you. Nothing was sent. Try again.',
        closed:
          'The face or fingerprint check was closed before it finished. Nothing was sent. Try again when you’re ready.',
        'never-asked':
          'Your phone didn’t open its face or fingerprint check. Nothing was sent. Try again, and if it keeps happening, reload this page.',
      }[why],
    )
    this.name = 'NotChecked'
  }
}

const unfocused = (err: unknown) =>
  /not focused|not have focus/i.test((err as Error)?.message ?? '')

const refused = (err: unknown) => /^(NotAllowed|Abort)Error$/.test((err as Error)?.name ?? '')

const listeners = new Set<(needed: boolean) => void>()

/** Hear when a check is waiting for the person to touch the page, and when it no longer is. */
export function onTouchNeeded(fn: (needed: boolean) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const tell = (needed: boolean) => {
  for (const fn of listeners) fn(needed)
}

const inFront = () => document.hasFocus() && document.visibilityState === 'visible'

/** Until a touch, or (when `orFront`) until the page is in front again by itself. */
function touched(orFront: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = (settle: () => void) => {
      clearInterval(t)
      window.removeEventListener('pointerup', touch, true)
      tell(false)
      settle()
    }
    const touch = () => end(resolve)
    const began = Date.now()
    const t = setInterval(() => {
      if (orFront && inFront()) end(resolve)
      else if (Date.now() - began > WAIT_MS) end(() => reject(new NotChecked('busy')))
    }, 250)
    window.addEventListener('pointerup', touch, true)
    tell(true)
  })
}

async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  let askedAgain = false
  for (let attempt = 1; ; attempt++) {
    const asked = performance.now()
    try {
      return await ask()
    } catch (err) {
      if (!unfocused(err)) {
        if (!refused(err)) throw err
        if (performance.now() - asked > TOO_FAST_MS) throw new NotChecked('closed')
        if (askedAgain) throw new NotChecked('never-asked')
        askedAgain = true
        await new Promise((r) => setTimeout(r, 400))
        continue
      }
      if (attempt === 4) throw new NotChecked('busy')
      // The page can say it's in front a moment before the phone agrees, so that is believed once.
      // Refused again, only a touch settles it.
      if (attempt > 1 || !inFront()) await touched(attempt === 1)
      else await new Promise((r) => setTimeout(r, 300))
    }
  }
}

interface Asks {
  startRegistration: (options: never) => Promise<unknown>
  startAuthentication: (options: never) => Promise<unknown>
}

/**
 * The same passkey calls, waiting for the person instead of failing. They are wrapped here and not
 * on `navigator.credentials`: Safari may drop that object and make a new one, without what was added.
 */
export const patient = <T extends Asks>(calls: T): T => ({
  ...calls,
  startRegistration: (options: never) => patiently(() => calls.startRegistration(options)),
  startAuthentication: (options: never) => patiently(() => calls.startAuthentication(options)),
})
