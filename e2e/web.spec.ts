import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { recordTx } from '../scripts/lib/deployments.js'

/*
 * One owner, one customer, each with their own virtual passkey device (Chrome's WebAuthn
 * emulation: real P-256 keys, verified on-chain by the same verifier as a phone's passkey).
 */

const SHOTS = 'docs/screenshots'

async function withPasskeyDevice(context: BrowserContext, page: Page) {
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

async function swipe(page: Page) {
  const thumb = page.locator('.swipe-thumb')
  const track = page.locator('.swipe')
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

test('till charges, checkout pays by swipe, tape updates live', async ({ browser }) => {
  // ---- Owner sets up on a phone ----
  const owner = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const ownerPage = await owner.newPage()
  await withPasskeyDevice(owner, ownerPage)

  await ownerPage.goto('/')
  await ownerPage.screenshot({ path: `${SHOTS}/home-390.png` })
  await ownerPage.goto('/start')
  await ownerPage.screenshot({ path: `${SHOTS}/start-390.png` })
  await ownerPage.getByLabel('Business name').fill("Ada's Bakery")
  await ownerPage.getByRole('button', { name: 'Make my business account' }).click()
  await expect(ownerPage.getByRole('heading', { name: 'Your till is ready.' })).toBeVisible({
    timeout: 240_000,
  })

  // ---- The till: type 1.25, charge ----
  await ownerPage.goto('/till')
  for (const k of ['1', '2', '5'])
    await ownerPage.getByRole('button', { name: k, exact: true }).click()
  await ownerPage.getByLabel('What is it for? (optional)').fill('Two meat pies')
  await ownerPage.screenshot({ path: `${SHOTS}/till-entry-390.png` })
  await ownerPage.getByRole('button', { name: 'Charge $1.25' }).click()
  await expect(ownerPage.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const link = await ownerPage.locator('.copy[data-value]').first().getAttribute('data-value')
  expect(link).toMatch(/\/pay\/pi_/)
  await ownerPage.screenshot({ path: `${SHOTS}/till-waiting-390.png` })

  // ---- The dashboard is open on the counter's laptop ----
  const desk = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: await owner.storageState(),
  })
  const deskPage = await desk.newPage()
  await deskPage.goto('/dashboard')
  const row = deskPage.locator('tbody tr').filter({ hasText: '$1.25' })
  await expect(row.getByText('Waiting')).toBeVisible()

  // ---- A customer opens the link on their own phone and swipes ----
  const customer = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const payPage = await customer.newPage()
  await withPasskeyDevice(customer, payPage)
  await payPage.goto(link as string)
  await expect(payPage.getByText('Swipe to pay $1.25')).toBeVisible()
  await payPage.screenshot({ path: `${SHOTS}/checkout-390.png` })

  // A tap is not a payment.
  await payPage.locator('.swipe-thumb').click()
  await expect(payPage.getByText('Swipe to pay $1.25')).toBeVisible()

  await payPage.getByText('Pay from a Stellar wallet instead').click()
  await payPage.screenshot({ path: `${SHOTS}/checkout-wallet-390.png`, fullPage: true })
  await payPage.getByText('Pay from a Stellar wallet instead').click()

  await swipe(payPage)
  await expect(payPage.locator('.paid-word')).toBeVisible({ timeout: 240_000 })
  await payPage.waitForTimeout(1200)
  await payPage.screenshot({ path: `${SHOTS}/checkout-paid-390.png` })

  // ---- The till flips to Paid, the tape updates without a reload ----
  await expect(ownerPage.locator('.foil-wrap[data-scraped]')).toBeVisible({ timeout: 60_000 })
  await ownerPage.waitForTimeout(1200)
  await ownerPage.screenshot({ path: `${SHOTS}/till-paid-390.png` })

  await expect(row.getByText('Paid')).toBeVisible({ timeout: 60_000 })
  const proof = await row.locator('a.proof').getAttribute('href')
  const hash = proof?.split('/tx/')[1]
  expect(hash).toMatch(/^[0-9a-f]{64}$/)
  recordTx(
    'webCheckoutPay',
    hash as string,
    'browser passkey account pays a till charge by swipe (Phase 4 web gate)',
  )
  await deskPage.waitForTimeout(2600)
  await deskPage.screenshot({ path: `${SHOTS}/dashboard-1440.png` })

  // ---- Wide screens ----
  await deskPage.goto('/till')
  await expect(deskPage.getByRole('button', { name: 'Type an amount' })).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/till-1440.png` })
  const wide = await customer.newPage()
  await wide.setViewportSize({ width: 1440, height: 900 })
  await wide.goto(link as string)
  await expect(wide.locator('.paid-word')).toBeVisible()
  await wide.screenshot({ path: `${SHOTS}/checkout-paid-1440.png` })
  await deskPage.goto('/')
  await deskPage.screenshot({ path: `${SHOTS}/home-1440.png` })
  const ownerPhone = await owner.newPage()
  await ownerPhone.goto('/dashboard')
  await expect(ownerPhone.getByRole('heading', { name: 'Payments' })).toBeVisible()
  await ownerPhone.screenshot({ path: `${SHOTS}/dashboard-390.png`, fullPage: true })
})
