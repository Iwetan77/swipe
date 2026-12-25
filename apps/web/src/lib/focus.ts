/*
 * A phone won't ask for a face or fingerprint while something else holds its attention: a call,
 * a notification pulled down, another app sliding over. The browser refuses at once, so Swipe
 * waits for the person to come back to the page and asks again.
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

function backOnPage(): Promise<void> {
  return new Promise((resolve, reject) => {
    const began = Date.now()
    window.focus()
    const t = setInterval(() => {
      const back = document.hasFocus() && document.visibilityState === 'visible'
      if (!back && Date.now() - began < WAIT_MS) return
      clearInterval(t)
      back ? resolve() : reject(new NotChecked('busy'))
    }, 250)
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
