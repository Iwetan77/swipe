import { expect, type Page, test } from '@playwright/test'
import { clinked, countNotes, SHOTS, withPasskeyDevice } from './helpers.js'

/*
 * Paying by shaking the phone, with a real payment. The customer never touches the ticket: the
 * page feels the movement, the passkey says who they are, and the shop's screen rings. The movement
 * is made up here, sent the way a phone reports it; everything after it is real.
 */

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }

/** Moves the phone back and forth, this hard (m/s²), four times a second. */
const sway = (page: Page, peak: number, ms: number) =>
  page.evaluate(
    async ([peak, ms]) => {
      const from = performance.now()
      for (let t = 0; t < ms; t = performance.now() - from) {
        const x = peak * Math.sin((2 * Math.PI * 4 * t) / 1000)
        window.dispatchEvent(
          new DeviceMotionEvent('devicemotion', { acceleration: { x, y: 0, z: 0 }, interval: 16 }),
        )
        await new Promise((r) => setTimeout(r, 16))
      }
    },
    [peak, ms] as const,
  )

test('a customer shakes their phone to pay', async ({ browser }) => {
  const shop = await browser.newContext(PHONE)
  const owner = await shop.newPage()
  await countNotes(owner)
  await withPasskeyDevice(shop, owner)
  await owner.goto('/start')
  await owner.getByLabel('Business name').fill('Ada Bakery')
  await owner.getByRole('button', { name: 'Make my business account' }).click()
  await expect(owner.getByRole('heading', { name: /ready to take payments/ })).toBeVisible({
    timeout: 240_000,
  })
  await owner.goto('/charge')
  for (const k of ['1', 'Point', '5'])
    await owner.getByRole('button', { name: k, exact: true }).click()
  await owner.getByRole('button', { name: 'Charge $1.50' }).click()
  await expect(owner.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const url = await owner.locator('.copy[data-value]').first().getAttribute('data-value')

  const phone = await browser.newContext({ ...PHONE, hasTouch: true, isMobile: true })
  const customer = await phone.newPage()
  await withPasskeyDevice(phone, customer)
  await customer.goto(url as string)
  await expect(customer.locator('.swipe[data-ready]')).toBeVisible()
  await expect(customer.getByText('Or shake to pay')).toHaveCount(0)

  // It is offered once the phone reports a movement. Walking about with it pays nothing.
  await sway(customer, 5, 2500)
  await expect(customer.getByText('Or shake to pay')).toBeVisible()
  await expect(customer.locator('.swipe')).toHaveAttribute('data-phase', 'idle')
  await customer.screenshot({ path: `${SHOTS}/shake-390.png` })

  // Turned off, it stays off, and a real shake does nothing.
  await customer.getByRole('button', { name: 'Turn off shake to pay' }).click()
  await customer.reload()
  await expect(customer.locator('.swipe[data-ready]')).toBeVisible()
  await sway(customer, 25, 2500)
  await expect(customer.locator('.swipe')).toHaveAttribute('data-phase', 'idle')
  await customer.getByRole('button', { name: 'Shake to pay instead' }).click()
  await expect(customer.getByText('Or shake to pay')).toBeVisible()

  // A fresh page: one shake, there and back.
  await customer.reload()
  await expect(customer.locator('.swipe[data-ready]')).toBeVisible()
  await sway(customer, 3, 1500)
  await expect(customer.getByText('Or shake to pay')).toBeVisible()
  // This phone is like an iPhone on a page nobody has touched: no face check before a touch.
  await customer.evaluate(() => {
    const proto = CredentialsContainer.prototype
    const real = proto.get
    let touched = false
    window.addEventListener('pointerup', () => (touched = true), true)
    proto.get = function (options) {
      if (touched) return real.call(this, options)
      return Promise.reject(new DOMException('The document is not focused.', 'NotAllowedError'))
    }
  })
  await sway(customer, 25, 250)
  await expect(customer.locator('.swipe')).toHaveAttribute('data-phase', 'busy')
  await expect(customer.getByText('Tap the screen to finish')).toBeVisible({ timeout: 60_000 })
  await customer.screenshot({ path: `${SHOTS}/shake-tap-390.png` })
  await customer.touchscreen.tap(195, 200)
  await expect(customer.getByText('You can close this page.')).toBeVisible({ timeout: 240_000 })
  await expect(owner.locator('.paid-word')).toBeVisible({ timeout: 60_000 })
  await clinked(owner)
})
