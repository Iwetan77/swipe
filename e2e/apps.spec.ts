import { type ChildProcess, spawn } from 'node:child_process'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { balanceIs, SHOTS, swipe, withPasskeyDevice } from './helpers.js'

/*
 * Taking payments inside someone else's site. The example shop runs on its own address with an
 * app key and a webhook, both set up on the Developers page.
 */

const SHOP = 'http://localhost:4100'
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }

let shop: ChildProcess | null = null
const heard: string[] = []
test.afterAll(() => {
  shop?.kill('SIGTERM')
})

async function openShop(env: Record<string, string>) {
  shop = spawn(process.execPath, ['--import', 'tsx', 'examples/shop/server.ts'], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  shop.stdout?.on('data', (c: Buffer) => heard.push(c.toString()))
  await expect
    .poll(
      () =>
        fetch(SHOP)
          .then((r) => r.ok)
          .catch(() => false),
      { timeout: 30_000 },
    )
    .toBe(true)
}

/** Says where a page got stuck, if it did. */
function tell(page: Page, who: string) {
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(`[${who}] ${m.text()}`)
  })
  page.on('pageerror', (e) => console.log(`[${who}] page error: ${e.message}`))
}

async function newOwner(browser: Browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  tell(page, 'owner')
  await withPasskeyDevice(context, page)
  await page.goto('/start')
  await page.getByLabel('Business name').fill('Corner Goods')
  await page.getByRole('button', { name: 'Make my business account' }).click()
  await expect(page.getByRole('heading', { name: /ready to take payments/ })).toBeVisible({
    timeout: 240_000,
  })
  return page
}

test('an app and a payment link take payments', async ({ browser }) => {
  // ---- Anyone can read the Developers page; a key takes an account ----
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const reading = await visitor.newPage()
  await reading.goto('/')
  await reading.getByRole('link', { name: 'Get paid inside your app' }).click()
  await expect(reading.getByRole('link', { name: 'Make an account or sign in' })).toBeVisible()
  await expect(reading.getByText('/swipe.js" async>')).toBeVisible()
  // A look tried on the page is the line to copy, on its own and in the server's code.
  await reading.getByRole('button', { name: 'Green' }).click()
  await reading.getByRole('button', { name: 'Square' }).click()
  await reading.getByRole('button', { name: 'Dark', exact: true }).click()
  await expect(
    reading.getByText("appearance: { color: '#0b6e4f', theme: 'dark', radius: 0 }"),
  ).toHaveCount(2)
  await expect(reading.locator('.dshow')).toHaveCSS('background-color', 'rgb(11, 110, 79)')
  await reading.screenshot({ path: `${SHOTS}/developers-1440.png`, fullPage: true })
  await visitor.close()

  const owner = await newOwner(browser)

  // ---- The owner gives their shop a key and hears about payments ----
  await owner.goto('/')
  await owner.getByRole('link', { name: 'Get paid inside your app' }).click()
  await owner.getByLabel('What will use it?').fill('My website')
  await owner.getByRole('button', { name: 'Make a key' }).click()
  const apiKey = await owner.locator('.dev-fresh .copy').getAttribute('data-value')
  await owner.getByLabel('Webhook address').fill(`${SHOP}/webhooks/swipe`)
  await owner.getByRole('button', { name: 'Save' }).click()
  await expect(owner.getByRole('button', { name: 'Saved' })).toBeVisible()
  await owner.getByRole('button', { name: 'Show the signing secret' }).click()
  const secret = await owner
    .locator('.copy')
    .filter({ hasText: 'Signing secret' })
    .getAttribute('data-value')
  await owner.screenshot({ path: `${SHOTS}/developers-1280.png`, fullPage: true })
  await openShop({
    SWIPE_API_KEY: apiKey ?? '',
    SWIPE_WEBHOOK_SECRET: secret ?? '',
    SWIPE_URL: process.env.WEB_URL ?? '',
    SWIPE_API_URL: process.env.API_URL ?? '',
  })

  // ---- A customer pays in a window over the shop, and never leaves it ----
  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await customer.newPage()
  tell(page, 'shop')
  await page.goto(SHOP)
  const [first] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'Buy the mug' }).click(),
  ])
  await expect(
    page.getByRole('heading', { name: 'Finish paying in the Swipe window' }),
  ).toBeVisible()
  await expect(first.getByText('Swipe to pay $2.25')).toBeVisible()
  // It opens in the shop's own green and corners, as the shop's code asks.
  await expect(first.locator('.pay')).toHaveCSS('background-color', 'rgb(31, 90, 67)')
  await expect(first.locator('.swipe-thumb')).toHaveCSS('border-radius', '10px')
  await expect(first.locator('.pay-ticket')).toHaveCount(0)
  // So does the box Swipe shows over the shop's page meanwhile.
  const show = page.getByRole('button', { name: 'Show the window' })
  await expect(show).toHaveCSS('background-color', 'rgb(31, 90, 67)')
  await expect(show).toHaveCSS('border-radius', '10px')
  // The shop asked for light, so someone who keeps Swipe dark sees it light, and stays dark after.
  const night = await browser.newContext(PHONE)
  await night.addInitScript(() => localStorage.setItem('swipe.look', 'dark'))
  const dark = await night.newPage()
  await dark.goto(first.url())
  await expect(dark.getByText('Swipe to pay $2.25')).toBeVisible()
  await expect(dark.locator('html')).not.toHaveAttribute('data-look')
  await dark.goto('/')
  await expect(dark.locator('html')).toHaveAttribute('data-look', 'dark')
  await night.close()
  await first.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.locator('#said')).toHaveText(
    'You closed the payment. If you had already swiped, we’ll email you when it lands.',
  )
  await expect(page.getByRole('heading', { name: /Finish paying/ })).toHaveCount(0)

  const [pay] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'Buy the tote' }).click(),
  ])
  tell(pay, 'checkout')
  await withPasskeyDevice(customer, pay)
  await expect(pay.getByText('Swipe to pay $1.50')).toBeVisible()
  // It waits for the shop's look, so nobody ever sees it in another colour first.
  const box = page.getByRole('dialog')
  await expect(box).toHaveCSS('opacity', '1')
  await expect(box.getByRole('button', { name: 'Show the window' })).toHaveCSS(
    'background-color',
    'rgb(31, 90, 67)',
  )
  await page.screenshot({ path: `${SHOTS}/app-shop-1280.png` })
  await pay.screenshot({ path: `${SHOTS}/app-window.png` })
  await swipe(pay)
  await expect(pay.getByRole('button', { name: 'Back to Corner Goods' })).toBeVisible({
    timeout: 240_000,
  })
  await pay.screenshot({ path: `${SHOTS}/app-window-paid.png` })
  await pay.waitForEvent('close')
  await expect(page.locator('#said')).toHaveText('Thank you! Your canvas tote is on its way.')
  await expect.poll(() => heard.join('')).toContain('paid by webhook')

  // ---- A browser that allows no window goes to checkout and comes back ----
  const phone = await browser.newContext(PHONE)
  const small = await phone.newPage()
  tell(small, 'phone')
  await withPasskeyDevice(phone, small)
  await small.addInitScript(() => {
    window.open = () => null
  })
  await small.goto(SHOP)
  await small.getByRole('button', { name: 'Buy the tote' }).click()
  await expect(small.getByText('Swipe to pay $1.50')).toBeVisible()
  await expect(small.getByRole('link', { name: 'Go back' })).toHaveAttribute('href', `${SHOP}/`)
  await small.screenshot({ path: `${SHOTS}/app-redirect-390.png` })
  await swipe(small)
  await expect(small.locator('#said')).toHaveText('Thank you! Your canvas tote is on its way.', {
    timeout: 240_000,
  })
  expect(small.url()).toMatch(/order=[0-9a-f]{8}&payment_intent=pi_/)

  // ---- A payment link: made once, opened by a customer who says who they are ----
  await owner.goto('/dashboard/links')
  await owner.getByRole('link', { name: 'Make a link' }).click()
  await owner.getByLabel('What’s it for?').fill('Pottery class')
  await owner.getByLabel('How much?').fill('1.75')
  await owner.getByLabel('Note for the customer (optional)').fill('Saturday, 10am. Clay included.')
  await owner.screenshot({ path: `${SHOTS}/link-new-1280.png`, fullPage: true })
  await owner.getByRole('button', { name: 'Make the link' }).click()
  await expect(owner.getByRole('heading', { name: 'Pottery class' })).toBeVisible()
  const url = await owner.locator('.copy[data-value]').getAttribute('data-value')
  expect(url).toMatch(/\/l\/pottery-class-[a-z0-9]{6}$/)

  await small.goto(url as string)
  await expect(small).toHaveTitle('Pay Corner Goods · Swipe')
  // A link the shop made in Swipe opens as Swipe's ticket. Over someone's site, it stays plain.
  await expect(small.locator('.pay-ticket .rcard')).toContainText('Pottery class')
  await small.goto(`${url}?from=app`)
  await expect(small.locator('.pay')).toContainText('Pottery class')
  await expect(small.locator('.pay-ticket')).toHaveCount(0)
  await small.goto(url as string)
  await small.getByLabel('Your name').fill('Ama')
  await small.screenshot({ path: `${SHOTS}/link-390.png` })
  await small.getByRole('button', { name: 'Continue to pay $1.75' }).click()
  await expect(small.getByText('Swipe to pay $1.75')).toBeVisible()
  await swipe(small)
  await expect(small.locator('.paid-word')).toBeVisible({ timeout: 240_000 })

  // It turns up on the open page by itself.
  await expect(owner.locator('.link-row')).toContainText('Ama', { timeout: 60_000 })
  await expect(owner.locator('.link-row .row-amount')).toHaveText('+$1.75')
  await owner.screenshot({ path: `${SHOTS}/link-1280.png`, fullPage: true })
  await owner.setViewportSize(PHONE.viewport)
  await owner.goto('/dashboard/links')
  await expect(owner.locator('.link-row')).toContainText('1 payment')
  await owner.screenshot({ path: `${SHOTS}/links-390.png` })
  await owner.goto('/developers')
  await expect(owner.locator('.dev-key')).toContainText('· used')
  await owner.screenshot({ path: `${SHOTS}/developers-390.png`, fullPage: true })

  // ---- Someone new adds money first, without leaving the payment ----
  const fresh = await browser.newContext(PHONE)
  const kofi = await fresh.newPage()
  await withPasskeyDevice(fresh, kofi)
  await kofi.goto(url as string)
  await kofi.getByLabel('Your name').fill('Kofi')
  await kofi.getByRole('button', { name: 'Continue to pay $1.75' }).click()
  await kofi.getByRole('button', { name: /^Add money/ }).click()
  await expect(kofi.getByRole('heading', { name: 'Add money' })).toBeVisible({ timeout: 120_000 })
  // It asks for what this payment needs.
  await expect(kofi.getByLabel('How much?')).toHaveValue('1.75')
  await kofi.getByRole('button', { name: '$5', exact: true }).click()
  await kofi
    .getByRole('button', { name: /Bitcoin/ })
    .first()
    .click()
  await kofi.screenshot({ path: `${SHOTS}/checkout-add-money-390.png`, fullPage: true })
  await kofi.getByRole('button', { name: 'Add with BTC' }).click()
  await kofi.getByRole('button', { name: 'I’ve sent it' }).click({ timeout: 60_000 })
  await expect(kofi.getByText('Your money is in. Swipe to pay.')).toBeVisible({ timeout: 120_000 })
  await balanceIs(kofi.locator('.pay-balance'), '5.00')
  await swipe(kofi)
  await expect(kofi.locator('.paid-word')).toBeVisible({ timeout: 240_000 })
  await balanceIs(kofi.locator('.pay-left'), '3.25')
  await fresh.close()

  // ---- Someone with a coin and no account pays with it, leaving halfway to send it ----
  const wallet = await browser.newContext(PHONE)
  const efe = await wallet.newPage()
  tell(efe, 'crypto')
  await efe.goto(url as string)
  await efe.getByLabel('Your name').fill('Efe')
  await efe.getByRole('button', { name: 'Continue to pay $1.75' }).click()
  await efe.getByRole('button', { name: 'Crypto', exact: true }).click()
  await efe.getByLabel('Find a coin or a network').fill('sol solana')
  await efe.getByRole('button', { name: /^SOL/ }).first().click()
  await efe.screenshot({ path: `${SHOTS}/checkout-crypto-390.png`, fullPage: true })
  await efe.getByRole('button', { name: 'Pay with SOL' }).click()
  await expect(efe.getByText('Only SOL on Solana.')).toBeVisible({ timeout: 60_000 })
  await efe.screenshot({ path: `${SHOTS}/checkout-crypto-send-390.png`, fullPage: true })
  await efe.reload()
  await efe.getByRole('button', { name: 'I’ve sent it' }).click({ timeout: 60_000 })
  await expect(efe.getByText('SOL received')).toBeVisible()
  // With coins on their way, this charge can't also be paid another way.
  await expect(efe.getByRole('button', { name: 'Dollars', exact: true })).toBeDisabled()
  await expect(efe.locator('.paid-word')).toBeVisible({ timeout: 120_000 })
  await wallet.close()
  // The shop got dollars, and can see what they were paid with.
  await owner.goto('/dashboard/payments')
  await owner.locator('.row').filter({ hasText: '$1.75' }).first().click()
  await expect(owner.getByText(/^Paid with [\d.]+ SOL on Solana/)).toBeVisible()

  // ---- Dollars can't go back as SOL, so the owner says where, before anything is sent ----
  const held = () =>
    small.evaluate(async () => {
      const { contractId } = JSON.parse(localStorage.getItem('swipe.wallet') ?? '{}')
      const res = await fetch(`/api/swipe/v1/accounts/${contractId}/balance`)
      return { contractId: contractId as string, amount: Number((await res.json()).amount) }
    })
  const start = await held()
  await owner.getByRole('button', { name: 'Refund', exact: true }).click()
  await expect(owner.getByLabel('How much?')).toHaveValue('1.75')
  await owner.getByLabel('How much?').fill('2')
  await expect(owner.getByText('Only $1.75 of this payment is left.')).toBeVisible()
  await expect(owner.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await owner.getByRole('button', { name: 'All of it' }).click()
  await owner.screenshot({ path: `${SHOTS}/refund-form-390.png`, fullPage: true })
  await owner.getByRole('button', { name: 'Continue' }).click()
  await expect(owner.getByText('They paid with SOL')).toBeVisible()
  const back = owner.locator('.refund-send')
  await expect(back.locator('.swipe')).toHaveAttribute('data-disabled')
  await owner.getByLabel('Where should it go?').fill(`${SHOP}/?to=${start.contractId}`)
  await expect(back.locator('.sendm-found')).toBeVisible()
  await owner.screenshot({ path: `${SHOTS}/refund-address-390.png`, fullPage: true })
  await swipe(owner, back)
  await expect(owner.locator('.timeline')).toContainText('$1.75 sent back', { timeout: 120_000 })
  await expect(owner.getByRole('button', { name: 'Refund', exact: true })).toHaveCount(0)

  // ---- The shop's server asks for part of an order back; it goes to whoever paid ----
  const ask = (path: string, body?: object) =>
    fetch(`${process.env.API_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': 'one-handle',
      },
      body: body ? JSON.stringify(body) : undefined,
    }).then((r) => r.json())
  const paidWith = (await ask('/v1/payment_intents?status=paid')).data as {
    id: string
    amount: string
    payer: string
  }[]
  const tote = paidWith.find((i) => i.amount === '1.5' && i.payer === start.contractId)
  const wants = { payment_intent: tote?.id, amount: '0.50', reason: 'A handle was loose' }
  expect(await ask('/v1/refunds', wants)).toMatchObject({ status: 'requested', amount: '0.5' })
  await owner.goto('/dashboard/payments')
  await expect(owner.locator('.row').filter({ hasText: 'Refunded' })).toHaveCount(1)
  await owner.screenshot({ path: `${SHOTS}/refunds-asked-390.png` })
  await owner.locator('.refunds-asked').getByText('A handle was loose').click()
  await expect(back.getByText('It goes to the account that paid')).toBeVisible()
  await owner.screenshot({ path: `${SHOTS}/refund-swipe-390.png`, fullPage: true })
  await swipe(owner, back)
  await expect(owner.locator('.timeline')).toContainText('$0.50 sent back: A handle was loose', {
    timeout: 120_000,
  })
  await owner.screenshot({ path: `${SHOTS}/refunded-390.png`, fullPage: true })
  // Both really arrived.
  await expect.poll(async () => (await held()).amount).toBeCloseTo(start.amount + 2.25, 6)

  // ---- The customer's receipt has its own page, and says what came back ----
  await small.goto(`/receipt/${tote?.id}`)
  await expect(small.getByText('Paid to Corner Goods')).toBeVisible()
  await expect(small.getByText('$0.50 of it was refunded')).toBeVisible()
  await expect(small.getByRole('button', { name: 'Share the receipt' })).toBeVisible()
  await expect(small.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    new RegExp(`/card/receipt/${tote?.id}$`),
  )
  await small.screenshot({ path: `${SHOTS}/receipt-390.png` })

  // ---- Off means off ----
  await owner.goto('/dashboard/links')
  await owner.locator('.link-row').click()
  await owner.getByRole('button', { name: 'Turn it off' }).click()
  await expect(owner.getByRole('heading', { name: 'This link is off' })).toBeVisible()
  await small.goto(url as string)
  await expect(small.getByText('isn’t taking payments here any more')).toBeVisible()
})
