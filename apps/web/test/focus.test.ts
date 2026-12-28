import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotChecked, onTouchNeeded, patient } from '../src/lib/focus'

/** The words an iPhone uses, passed on by the passkey library with their name. */
const unfocused = () =>
  Object.assign(new Error('The document is not focused.'), { name: 'NotAllowedError' })

let front = true
let page: EventTarget

const calls = (start: () => Promise<unknown>) =>
  patient({ startRegistration: start, startAuthentication: start })

beforeEach(() => {
  vi.useFakeTimers()
  front = true
  page = new EventTarget()
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', {
    hasFocus: () => front,
    get visibilityState() {
      return front ? 'visible' : 'hidden'
    },
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a face or fingerprint check the phone will not start', () => {
  it('asks for a touch, then checks', async () => {
    let touched = false
    const heard: boolean[] = []
    const stop = onTouchNeeded((n) => heard.push(n))
    const asked = vi.fn(async () => {
      if (!touched) throw unfocused()
      return 'signed'
    })
    const answer = calls(asked).startAuthentication({} as never)
    await vi.advanceTimersByTimeAsync(5000)
    expect(heard).toEqual([true])
    expect(asked).toHaveBeenCalledTimes(2)
    touched = true
    page.dispatchEvent(new Event('pointerup'))
    expect(await answer).toBe('signed')
    expect(heard).toEqual([true, false])
    stop()
  })

  it('goes on by itself when the page comes back in front', async () => {
    front = false
    const answer = calls(async () => {
      if (!front) throw unfocused()
      return 'signed'
    }).startRegistration({} as never)
    await vi.advanceTimersByTimeAsync(3000)
    front = true
    await vi.advanceTimersByTimeAsync(300)
    expect(await answer).toBe('signed')
  })

  it('gives up in our words, never the browser’s', async () => {
    const answer = calls(async () => {
      throw unfocused()
    })
      .startAuthentication({} as never)
      .catch((e) => e)
    await vi.advanceTimersByTimeAsync(60_000)
    const err = await answer
    expect(err).toBeInstanceOf(NotChecked)
    expect(err.message).not.toMatch(/document/i)
  })
})
