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
  // The server draws the track before the page's script runs; swipe once it's live.
  await expect(page.locator('.swipe[data-ready]')).toBeVisible()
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

test('charge takes a payment, checkout pays by swipe, tape updates live', async ({ browser }) => {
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
  await expect(ownerPage.getByRole('heading', { name: /ready to take payments/ })).toBeVisible({
    timeout: 240_000,
  })

  // ---- Charge: type 1.25 ----
  await ownerPage.goto('/charge')
  for (const k of ['1', 'Point', '2', '5'])
    await ownerPage.getByRole('button', { name: k, exact: true }).click()
  await ownerPage.getByLabel('What it’s for').fill('Two meat pies')
  await ownerPage.screenshot({ path: `${SHOTS}/charge-entry-390.png` })
  await ownerPage.getByRole('button', { name: 'Charge $1.25' }).click()
  await expect(ownerPage.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const link = await ownerPage.locator('.copy[data-value]').first().getAttribute('data-value')
  expect(link).toMatch(/\/pay\/pi_/)
  await ownerPage.screenshot({ path: `${SHOTS}/charge-waiting-390.png` })

  // ---- The dashboard is open on the counter's laptop ----
  const desk = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: await owner.storageState(),
  })
  const deskPage = await desk.newPage()
  await deskPage.goto('/dashboard')
  const row = deskPage.locator('.tape-line').filter({ hasText: '$1.25' })
  await expect(row.locator('.tape-status')).toHaveText('Waiting')

  // ---- A customer opens the link on their own phone and swipes ----
  const customer = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const payPage = await customer.newPage()
  await withPasskeyDevice(customer, payPage)
  // When the customer's side stalls, say where: its console errors and any API call that failed.
  payPage.on('console', (m) => {
    if (m.type() === 'error') console.log(`[customer] ${m.text()}`)
  })
  payPage.on('pageerror', (e) => console.log(`[customer] page error: ${e.message}`))
  payPage.on('requestfailed', (r) => console.log(`[customer] failed: ${r.url()}`))
  payPage.on('response', async (r) => {
    if (r.status() >= 400)
      console.log(
        `[customer] ${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 300)}`,
      )
  })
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
  const swiped = async () =>
    `${await payPage.locator('.swipe').getAttribute('data-phase')} ${await payPage.locator('.swipe-under').textContent()}`
  console.log(`[customer] after the swipe: ${await swiped()}`)
  await expect(payPage.locator('.paid-word')).toBeVisible({ timeout: 240_000 })
  await payPage.waitForTimeout(1200)
  await payPage.screenshot({ path: `${SHOTS}/checkout-paid-390.png` })

  // ---- Charge flips to Paid, the tape updates without a reload ----
  await expect(ownerPage.locator('.foil-wrap[data-scraped]')).toBeVisible({ timeout: 60_000 })
  await ownerPage.waitForTimeout(1200)
  await ownerPage.screenshot({ path: `${SHOTS}/charge-paid-390.png` })

  await expect(row.locator('.tape-status')).toHaveText('Paid', { timeout: 60_000 })
  const proof = await ownerPage.locator('.paid-detail a').getAttribute('href')
  const hash = proof?.split('/tx/')[1]
  expect(hash).toMatch(/^[0-9a-f]{64}$/)
  recordTx(
    'webCheckoutPay',
    hash as string,
    'browser passkey account pays a charge by swipe (Phase 4 web gate)',
  )
  await deskPage.waitForTimeout(2600)
  await deskPage.screenshot({ path: `${SHOTS}/dashboard-1440.png` })

  // ---- The payment's own page, from the list ----
  await deskPage.goto('/dashboard/payments')
  await expect(deskPage.locator('.row').filter({ hasText: 'Two meat pies' })).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/payments-1440.png` })
  await deskPage.locator('.row').filter({ hasText: 'Two meat pies' }).click()
  await expect(deskPage.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  await deskPage.waitForTimeout(1200)
  await deskPage.screenshot({ path: `${SHOTS}/payment-1440.png` })

  // ---- A charge cancelled at the counter can't be paid afterwards ----
  await deskPage.goto('/charge')
  await expect(deskPage.getByRole('button', { name: 'Type an amount' })).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/charge-1440.png` })
  await deskPage.keyboard.type('2')
  await deskPage.keyboard.press('Enter')
  await expect(deskPage.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const cancelled = await deskPage.locator('.copy[data-value]').first().getAttribute('data-value')
  await deskPage.screenshot({ path: `${SHOTS}/charge-waiting-1440.png` })
  await deskPage.getByRole('button', { name: 'Cancel this charge' }).click()
  await expect(deskPage.getByRole('button', { name: 'Type an amount' })).toBeVisible({
    timeout: 120_000,
  })
  await payPage.goto(cancelled as string)
  await expect(payPage.getByText(/This charge has closed/)).toBeVisible()
  await payPage.screenshot({ path: `${SHOTS}/checkout-closed-390.png` })

  // ---- Wide screens ----
  const wide = await customer.newPage()
  await wide.setViewportSize({ width: 1440, height: 900 })
  await wide.goto(link as string)
  await expect(wide.locator('.paid-word')).toBeVisible()
  await wide.screenshot({ path: `${SHOTS}/checkout-paid-1440.png` })
  await deskPage.goto('/')
  await deskPage.screenshot({ path: `${SHOTS}/home-1440.png` })
  const ownerPhone = await owner.newPage()
  await ownerPhone.goto('/dashboard')
  await expect(ownerPhone.locator('.tape-line').first()).toBeVisible()
  await ownerPhone.waitForTimeout(1600)
  // Viewport captures: the dock floats over the page, so a full-page capture would draw it mid-page.
  await ownerPhone.screenshot({ path: `${SHOTS}/dashboard-390.png` })
  await ownerPhone.locator('.tape').scrollIntoViewIfNeeded()
  await ownerPhone.screenshot({ path: `${SHOTS}/dashboard-tape-390.png` })
})
