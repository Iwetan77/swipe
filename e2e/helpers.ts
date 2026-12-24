import { type BrowserContext, expect, type Locator, type Page } from '@playwright/test'

/*
 * One owner, one customer, each with their own virtual passkey device (Chrome's WebAuthn
 * emulation: real P-256 keys, verified on-chain by the same verifier as a phone's passkey).
 */

export const SHOTS = 'docs/screenshots'

export async function withPasskeyDevice(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
}

/** Counts the notes this page plays aloud: only those started while its sound is awake. */
export const countNotes = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { notes: number }
    w.notes = 0
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when) {
      if (this.context.state === 'running') w.notes++
      return start.call(this, when)
    }
  })

/** The coins clinked here. */
export const clinked = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => (window as unknown as { notes: number }).notes))
    .toBeGreaterThan(10)

/** The balance reads exactly this: rolling figures hold every digit, so what they say is their label. */
export async function balanceIs(where: Locator, amount: string) {
  const figure = where.getByRole('img', { name: amount, exact: true })
  await expect(figure).toBeVisible({ timeout: 30_000 })
  // And what is seen is that amount: each digit's window shows one figure, turned to its value.
  await expect
    .poll(() =>
      figure.evaluate((el) =>
        [...el.children]
          .map((cell) => {
            const box = cell.getBoundingClientRect()
            const seen = [...cell.querySelectorAll('.odo-reel > span')].filter((n) => {
              const at = n.getBoundingClientRect()
              const middle = at.top + at.height / 2
              return middle > box.top && middle < box.bottom
            })
            return cell.matches('.odo-digit')
              ? seen.map((n) => n.textContent).join('')
              : cell.textContent
          })
          .join(''),
      ),
    )
    .toBe(amount)
}

export async function swipe(page: Page, within?: Locator) {
  const scope = within ?? page.locator('body')
  const thumb = scope.locator('.swipe-thumb').first()
  const track = scope.locator('.swipe').first()
  // The server draws the track before the page's script runs; swipe once it's live.
  // Live means drawn by its script and enabled (a key's swipes wait for the owner's passkey).
  await expect(scope.locator('.swipe[data-ready]:not([data-disabled])').first()).toBeVisible()
  // Mouse events land at screen coordinates: bring the track to the middle, clear of the dock.
  await track.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const t = await thumb.boundingBox()
  const k = await track.boundingBox()
  if (!t || !k) throw new Error('swipe track not visible')
  const y = t.y + t.height / 2
  await page.mouse.move(t.x + t.width / 2, y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(t.x + t.width / 2 + ((k.width - t.width) * i) / 12, y)
  await page.mouse.up()
}

/** Waits for a page's one-time entrance animations (not its loops) to finish. */
export async function drawn(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.timeline instanceof DocumentTimeline)
        .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished),
    ).then(() => undefined),
  )
}
