import { type BrowserContext, expect, type Locator, type Page, test } from '@playwright/test'
import { Keypair } from '@stellar/stellar-sdk'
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

/** Counts the notes this page plays aloud: only those started while its sound is awake. */
const countNotes = (page: Page) =>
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
const clinked = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => (window as unknown as { notes: number }).notes))
    .toBeGreaterThan(10)

/** The balance reads exactly this: rolling figures hold every digit, so what they say is their label. */
async function balanceIs(where: Locator, amount: string) {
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

async function swipe(page: Page, within?: Locator) {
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
async function drawn(page: Page) {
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

test('charge takes a payment, checkout pays by swipe, tape updates live', async ({ browser }) => {
  // ---- Owner sets up on a phone ----
  const owner = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const ownerPage = await owner.newPage()
  await countNotes(ownerPage)
  await withPasskeyDevice(owner, ownerPage)

  await ownerPage.goto('/')
  await drawn(ownerPage)
  await ownerPage.screenshot({ path: `${SHOTS}/home-390.png` })

  // The landing page as a stranger sees it: its ticket swipes and its key refuses to overspend.
  const visitor = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const landing = await visitor.newPage()
  await landing.goto('/')
  await drawn(landing)
  await landing.screenshot({ path: `${SHOTS}/home-1440.png` })
  const thumb = await landing.locator('.try .swipe-thumb').boundingBox()
  if (!thumb) throw new Error('the landing ticket has no thumb to swipe')
  await landing.mouse.move(thumb.x + 30, thumb.y + 30)
  await landing.mouse.down()
  await landing.mouse.move(thumb.x + 330, thumb.y + 30, { steps: 8 })
  await landing.mouse.up()
  await expect(landing.locator('.try .paid-word')).toBeVisible()
  await landing.getByRole('button', { name: /Generator/ }).click()
  await expect(landing.locator('.kdemo-tape')).toContainText('Refused')
  await visitor.close()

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
  await countNotes(payPage)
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
  await clinked(payPage)

  // ---- Charge flips to Paid, the tape updates without a reload ----
  await expect(ownerPage.locator('.foil-wrap[data-scraped]')).toBeVisible({ timeout: 60_000 })
  await ownerPage.waitForTimeout(1200)
  await ownerPage.screenshot({ path: `${SHOTS}/charge-paid-390.png` })
  await clinked(ownerPage)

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

  // ---- Another customer has naira, not dollars ----
  await ownerPage.goto('/charge')
  for (const k of ['3', 'Point', '5'])
    await ownerPage.getByRole('button', { name: k, exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Charge $3.50' }).click()
  await expect(ownerPage.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const nairaLink = await ownerPage.locator('.copy[data-value]').first().getAttribute('data-value')
  const nairaPhone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const nairaPage = await nairaPhone.newPage()
  await nairaPage.goto(nairaLink as string)
  await nairaPage.getByRole('button', { name: 'Naira', exact: true }).click()
  await nairaPage.getByRole('button', { name: 'Get an account number' }).click()
  await expect(nairaPage.getByText('Account number', { exact: true })).toBeVisible({
    timeout: 60_000,
  })
  await nairaPage.screenshot({ path: `${SHOTS}/checkout-naira-390.png`, fullPage: true })
  await nairaPage.getByRole('button', { name: 'I’ve sent it' }).click()
  await expect(nairaPage.getByText('Naira received')).toBeVisible()
  // With naira on its way, this charge can't also be paid in dollars.
  await expect(nairaPage.getByRole('button', { name: 'Dollars', exact: true })).toBeDisabled()
  await expect(nairaPage.locator('.paid-word')).toBeVisible({ timeout: 120_000 })
  await expect(ownerPage.locator('.foil-wrap[data-scraped]')).toBeVisible({ timeout: 60_000 })
  await nairaPhone.close()

  // ---- A customer without enough money adds some, inside the checkout ----
  await ownerPage.goto('/charge')
  await ownerPage.getByRole('button', { name: '7', exact: true }).click()
  await ownerPage.getByRole('button', { name: 'Charge $7.00' }).click()
  await expect(ownerPage.getByText('Waiting for payment')).toBeVisible({ timeout: 120_000 })
  const bigLink = await ownerPage.locator('.copy[data-value]').first().getAttribute('data-value')
  await payPage.goto(bigLink as string)
  const shortOf = payPage.getByRole('heading', { name: /You need \$\d+\.\d\d more/ })
  // Its starter dollars are spent, so the account can't cover $7. It can see that before it swipes.
  await balanceIs(payPage.locator('.pay-balance'), '3.75')
  await swipe(payPage)
  await expect(shortOf).toBeVisible({ timeout: 120_000 })
  // It has $3.75 left. Adding $10 leaves change, which it pays someone's bill with further on.
  await payPage.getByRole('button', { name: '$10', exact: true }).click()
  await payPage
    .getByRole('button', { name: /Bitcoin/ })
    .first()
    .click()
  await payPage.screenshot({ path: `${SHOTS}/checkout-topup-390.png`, fullPage: true })
  await payPage.getByRole('button', { name: 'Add with BTC' }).click()
  await payPage.getByRole('button', { name: 'I’ve sent it' }).click({ timeout: 60_000 })
  await expect(payPage.getByText('Your money is in. Swipe to pay.')).toBeVisible({
    timeout: 120_000,
  })
  await balanceIs(payPage.locator('.pay-balance'), '13.75')
  await payPage.screenshot({ path: `${SHOTS}/checkout-balance-390.png`, fullPage: true })
  await swipe(payPage)
  await expect(payPage.locator('.paid-word')).toBeVisible({ timeout: 240_000 })
  await balanceIs(payPage.locator('.pay-left'), '6.75')
  // Paid, and curious: the way to the home page.
  await payPage.getByRole('link', { name: 'Visit Swipe’s home page' }).click()
  await expect(payPage).toHaveURL(/:\d+\/$/)
  await payPage.goto('/wallet')
  await expect(payPage.getByRole('heading', { name: 'Add money' })).toBeVisible()
  await balanceIs(payPage.locator('.wallet .rcard-denom'), '6.75')
  await payPage.screenshot({ path: `${SHOTS}/wallet-390.png`, fullPage: true })

  // ---- It sends some on: refused where nobody is, delivered where the shop is ----
  const shopAccount = await ownerPage.evaluate(
    () => JSON.parse(localStorage.getItem('swipe.shops') as string)[0].contractId as string,
  )
  await payPage.getByRole('button', { name: 'Withdraw', exact: true }).click()
  await payPage.screenshot({ path: `${SHOTS}/wallet-withdraw-390.png`, fullPage: true })
  await payPage.getByRole('button', { name: /Someone on Swipe/ }).click()
  const whoTo = payPage.getByLabel('Who to?')
  await whoTo.fill('CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM')
  await expect(payPage.locator('.sendm-who')).toContainText('Money sent there is lost', {
    timeout: 30_000,
  })
  await payPage.getByLabel('How much?').fill('1')
  await expect(payPage.locator('.swipe')).toHaveAttribute('data-disabled', 'true')
  await whoTo.fill(shopAccount)
  await expect(payPage.locator('.sendm-found')).toContainText("Ada's Bakery", { timeout: 30_000 })
  await payPage.screenshot({ path: `${SHOTS}/wallet-send-390.png`, fullPage: true })
  await swipe(payPage)
  await expect(payPage.getByText('$1.00 sent.')).toBeVisible({ timeout: 120_000 })
  await balanceIs(payPage.locator('.wallet .rcard-denom'), '5.75')

  // ---- And takes some out to a bank: the dollars leave, and it says nothing arrives yet ----
  await payPage.getByRole('button', { name: 'Somewhere else' }).click()
  await payPage.getByRole('button', { name: /My bank/ }).click()
  await payPage.getByLabel('Which bank?').selectOption({ label: 'Access Bank' })
  await payPage.getByLabel('Account number').fill('0123456789')
  await expect(payPage.locator('.sendm-found')).toContainText('6789', { timeout: 30_000 })
  await payPage.getByLabel('How much?').fill('2')
  await expect(payPage.locator('.out-gets')).toContainText('₦3,069.00', { timeout: 30_000 })
  await payPage.screenshot({ path: `${SHOTS}/wallet-bank-390.png`, fullPage: true })
  await swipe(payPage)
  await expect(payPage.getByText('$2.00 withdrawn.')).toBeVisible({ timeout: 120_000 })
  await expect(payPage.getByText(/won’t reach Access Bank 6789/)).toBeVisible()
  await balanceIs(payPage.locator('.wallet .rcard-denom'), '3.75')

  // ---- To a wallet on another network: a wrong kind of address is refused before it's signed ----
  await payPage.getByRole('button', { name: 'Somewhere else' }).click()
  await payPage.getByRole('button', { name: /A crypto wallet/ }).click()
  await payPage
    .getByRole('button', { name: /Bitcoin/ })
    .first()
    .click()
  await payPage
    .getByLabel('Your Bitcoin address')
    .fill('0x52908400098527886E0F7030069857D2E4169EE7')
  await payPage.getByLabel('How much?').fill('1.5')
  await swipe(payPage)
  await expect(payPage.getByText(/That is not a Bitcoin address/)).toBeVisible({ timeout: 60_000 })
  await payPage
    .getByLabel('Your Bitcoin address')
    .fill('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')
  await payPage.screenshot({ path: `${SHOTS}/wallet-crypto-390.png`, fullPage: true })
  await swipe(payPage)
  await expect(payPage.getByText('$1.50 withdrawn.')).toBeVisible({ timeout: 120_000 })
  await balanceIs(payPage.locator('.wallet .rcard-denom'), '2.25')
  await deskPage.goto('/dashboard/payments')
  await deskPage.locator('.row').filter({ hasText: '$3.50' }).first().click()
  await expect(deskPage.getByText(/Paid in naira, ₦/)).toBeVisible()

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
  const ownerPhone = await owner.newPage()
  await ownerPhone.goto('/dashboard')
  await expect(ownerPhone.locator('.tape-line').first()).toBeVisible()
  await ownerPhone.waitForTimeout(1600)
  // Viewport captures: the dock floats over the page, so a full-page capture would draw it mid-page.
  await ownerPhone.screenshot({ path: `${SHOTS}/dashboard-390.png` })
  await ownerPhone.locator('.tape').scrollIntoViewIfNeeded()
  await ownerPhone.screenshot({ path: `${SHOTS}/dashboard-tape-390.png` })

  // ---- Keys: the owner gives a staff member a key with limits the chain holds ----
  // The passkey lives in this page's virtual authenticator, so the owner stays on this page.
  const keys = ownerPage
  await keys.goto('/dashboard/keys')
  await expect(keys.getByText('Only your passkey can spend')).toBeVisible()
  await keys.screenshot({ path: `${SHOTS}/keys-empty-390.png` })
  await keys.getByRole('link', { name: /Staff key/ }).click()
  await keys.getByLabel('Name').fill('Tunde, deliveries')
  await keys.getByLabel('Spending limit').fill('5')
  await keys.getByLabel('Ask me above').fill('2')
  await keys.screenshot({ path: `${SHOTS}/key-new-390.png` })
  await keys.getByRole('button', { name: 'Add key with passkey' }).click()
  await expect(keys.getByText('On the account')).toBeVisible({ timeout: 180_000 })
  const secret = await keys.locator('.copy[data-value]').getAttribute('data-value')
  expect(secret).toMatch(/^S[A-Z2-7]{55}$/)
  await keys.screenshot({ path: `${SHOTS}/key-secret-390.png` })
  await keys.getByLabel(/saved the secret/).check()
  await keys.getByRole('button', { name: 'Done' }).click()
  await expect(keys.getByRole('heading', { name: 'Tunde, deliveries' })).toBeVisible()
  await expect(keys.locator('.keyhero-sub')).toContainText('$5.00')

  // The key holder asks for $3.00, above the $2.00 the owner said to ask about. The ask is signed
  // by the key itself, so nobody else can ask in its name.
  const holder = Keypair.fromSecret(secret as string)
  const supplier = Keypair.random().publicKey()
  const signedAt = Date.now()
  const asked = await fetch(`${process.env.API_URL}/v1/key_requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      public_key: holder.publicKey(),
      to: supplier,
      amount: '3.00',
      note: 'Flour from the mill',
      signed_at: signedAt,
      signature: Buffer.from(
        holder.sign(
          Buffer.from(`swipe:approval:${holder.publicKey()}:${supplier}:3.00:${signedAt}`),
        ),
      ).toString('base64'),
    }),
  })
  expect(asked.status).toBe(201)

  await keys.goto('/dashboard/keys')
  const ask = keys.locator('.keys-ask')
  await expect(ask).toContainText('$3.00')
  await ask.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await keys.screenshot({ path: `${SHOTS}/keys-ask-390.png` })
  await swipe(keys, ask)
  await expect(ask.getByText('Approved. It can pay once.')).toBeVisible({ timeout: 120_000 })
  await expect(ask).toHaveCount(0, { timeout: 10_000 })
  await keys.screenshot({ path: `${SHOTS}/keys-390.png` })

  // The counter's laptop sees the key and the approval the chain now holds.
  await deskPage.goto('/dashboard/keys')
  await expect(deskPage.locator('.keys-row')).toContainText('Tunde, deliveries')
  await deskPage.screenshot({ path: `${SHOTS}/keys-1440.png`, fullPage: true })
  await deskPage.locator('.keys-row').first().click()
  await expect(deskPage.getByText('Approved, not used yet')).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/key-1440.png`, fullPage: true })

  // Swipe to freeze, on the phone with the passkey.
  await keys.locator('.keys-row').first().click()
  await swipe(keys, keys.locator('.keydetail-freeze'))
  await expect(keys.locator('.keyhero[data-frozen]')).toBeVisible({ timeout: 120_000 })
  await keys.waitForTimeout(1200)
  await keys.evaluate(() => window.scrollTo(0, 0))
  await keys.screenshot({ path: `${SHOTS}/key-frozen-390.png` })

  // Settings: the business, and the network switch. Only testnet has an API on this server.
  await deskPage.goto('/dashboard/settings')
  const nets = deskPage.locator('.settings-net-row')
  await expect(nets.filter({ hasText: 'Testnet' })).toHaveAttribute('aria-pressed', 'true')
  const main = nets.filter({ hasText: 'Mainnet' })
  await expect(main).toContainText('Not set up')
  await expect(main).toContainText('No Swipe API for mainnet is set up on this server.')
  await expect(main).toBeDisabled()
  await deskPage.screenshot({ path: `${SHOTS}/settings-1440.png`, fullPage: true })
  // The look: dark goes on at once, is still on after a reload and on other pages, and comes off.
  const look = deskPage.getByRole('group', { name: 'Look' })
  const root = deskPage.locator('html')
  await expect(look.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
  await look.getByRole('button', { name: 'Dark' }).click()
  await expect(root).toHaveAttribute('data-look', 'dark')
  await deskPage.reload()
  await expect(look.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true')
  await deskPage.goto('/dashboard')
  await expect(root).toHaveAttribute('data-look', 'dark')
  await expect(deskPage.locator('body')).toHaveCSS('background-color', 'rgb(26, 20, 16)')
  await expect(deskPage.getByRole('heading', { level: 1 })).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/dashboard-dark-1440.png` })
  await deskPage.goto('/dashboard/settings')
  await look.getByRole('button', { name: 'Light' }).click()
  await expect(root).not.toHaveAttribute('data-look', 'dark')
  await keys.getByRole('link', { name: 'Settings' }).click()
  await expect(keys.locator('.settings-net-row').first()).toBeVisible()
  await keys.screenshot({ path: `${SHOTS}/settings-390.png` })
  // The same button closes them again.
  await keys.getByRole('link', { name: 'Close settings' }).click()
  await expect(keys).toHaveURL(/\/dashboard$/)
  await expect(keys.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()

  // ---- Invoices: billed to one person, paid by another through a 24-hour link ----
  await deskPage.goto('/dashboard/invoices')
  await expect(deskPage.getByText('No invoices yet')).toBeVisible()
  await deskPage.getByRole('link', { name: 'New invoice' }).click()
  await deskPage.getByLabel('Bill to').fill('Kola Foods')
  await deskPage.getByLabel('Item 1', { exact: true }).fill('Sourdough, wholesale')
  await deskPage.getByLabel('Qty', { exact: true }).fill('4')
  await deskPage.getByLabel('Price each', { exact: true }).fill('0.50')
  await deskPage.getByLabel('Note on the invoice (optional)').fill('Thanks, Kola!')
  await expect(deskPage.locator('.invnew-total strong')).toHaveText('$2.00')
  await deskPage.screenshot({ path: `${SHOTS}/invoice-new-1440.png`, fullPage: true })
  await deskPage.getByRole('button', { name: 'Send invoice' }).click()
  await expect(deskPage.locator('.invdoc-number')).toContainText('INV-0001')
  await deskPage.screenshot({ path: `${SHOTS}/invoice-1440.png`, fullPage: true })
  const billLink = await deskPage.locator('.copy[data-value*="/pay/"]').getAttribute('data-value')
  expect(billLink).toBeTruthy()

  // The person billed opens it and asks someone else to pay.
  const billed = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  })
  const kola = await billed.newPage()
  await kola.goto(billLink as string)
  await expect(kola.getByText('Swipe to pay $2.00')).toBeVisible()
  await kola.locator('.pay-invoice summary').click()
  await expect(kola.locator('.pay-invoice-lines')).toContainText('Sourdough, wholesale × 4')
  await kola.locator('.pay-invoice').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await kola.screenshot({ path: `${SHOTS}/invoice-checkout-390.png` })
  await kola.getByRole('button', { name: 'Ask someone else to pay' }).click()
  await kola.getByLabel('Your name').fill('Kola')
  await kola.getByLabel('A note for them (optional)').fill('Uncle, could you cover the bread?')
  await kola.getByRole('button', { name: 'Make the link' }).click()
  const askLink = await kola.locator('.copy[data-value*="/p/"]').getAttribute('data-value')
  expect(askLink).toMatch(/\/p\/pl_/)
  await kola.locator('.pay-ask').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await kola.screenshot({ path: `${SHOTS}/invoice-ask-390.png` })

  // The relative opens that link on their own phone (with a Swipe account) and swipes.
  // Their balance is slow to arrive; the swipe bar must not move when it does.
  const slowBalance = '**/v1/accounts/*/balance'
  await payPage.route(slowBalance, async (route) => {
    await new Promise((r) => setTimeout(r, 2500))
    await route.continue()
  })
  await payPage.goto(askLink as string)
  await expect(payPage.getByText('Kola asked you to pay this')).toBeVisible()
  await expect(payPage.locator('.swipe[data-ready]')).toBeVisible()
  await expect(payPage.locator('.pay-balance strong')).toHaveCount(0)
  const barTop = () => payPage.locator('.swipe').evaluate((el) => (el as HTMLElement).offsetTop)
  const barBefore = await barTop()
  await expect(payPage.locator('.pay-balance strong')).toBeVisible()
  expect(await barTop()).toBe(barBefore)
  await payPage.unroute(slowBalance)
  await expect(payPage.getByText('Uncle, could you cover the bread?')).toBeVisible()
  await payPage.screenshot({ path: `${SHOTS}/invoice-pay-for-someone-390.png` })
  // They close the check: told so, and nothing is sent. Next time the phone refuses at once,
  // before anyone could have answered: Swipe asks again by itself, and it's paid.
  await payPage.evaluate(() => {
    const c = navigator.credentials
    const real = c.get.bind(c)
    const no = () => new DOMException('The operation is not allowed.', 'NotAllowedError')
    let asked = 0
    c.get = async (options) => {
      asked += 1
      if (asked === 1) await new Promise((r) => setTimeout(r, 1200))
      if (asked <= 2) throw no()
      return real(options)
    }
  })
  await swipe(payPage)
  await expect(payPage.getByText('check was closed before it finished')).toBeVisible()
  await payPage.screenshot({ path: `${SHOTS}/checkout-check-closed-390.png` })
  await payPage.waitForTimeout(800) // the thumb springs home
  // And the network never answers the first question: Swipe gives up on it and asks again.
  let silent = 0
  const rpcUrl = /soroban-testnet\.stellar\.org/
  await payPage.route(rpcUrl, async (route) => {
    if (silent++ > 0) await route.continue()
  })
  await swipe(payPage)
  await expect(payPage.locator('.paid-word')).toBeVisible({ timeout: 240_000 })
  expect(silent).toBeGreaterThan(1)
  await payPage.unroute(rpcUrl)

  // The business sees it paid, and by whose link.
  await deskPage.reload()
  await expect(deskPage.locator('.invdoc-status')).toHaveText('Paid', { timeout: 60_000 })
  await expect(deskPage.locator('.invdoc-links')).toContainText('Kola asked someone to pay')
  await deskPage.screenshot({ path: `${SHOTS}/invoice-paid-1440.png`, fullPage: true })
  await deskPage.goto('/dashboard/invoices')
  await expect(deskPage.locator('.invoice-row')).toContainText('Kola Foods')
  await deskPage.screenshot({ path: `${SHOTS}/invoices-1440.png`, fullPage: true })
  await billed.close()

  // ---- Payouts: one owner signature pays a list; each line reports paid or not ----
  const payee = await payPage.evaluate(
    () =>
      (JSON.parse(localStorage.getItem('swipe.wallet') ?? '{}') as { contractId: string })
        .contractId,
  )
  // A brand-new address that can't hold USDC yet: the contract must refuse just that line.
  const noTrust = Keypair.random().publicKey()
  await deskPage.goto('/dashboard/payouts')
  await expect(deskPage.getByText('No payouts yet')).toBeVisible()
  await deskPage.getByRole('link', { name: 'New payout' }).click()
  await deskPage.getByLabel('What’s it for?').fill('Weekend helpers')
  // One person typed in: the page says whose address it is before anyone is paid.
  const tunde = deskPage.locator('.payee').first()
  await tunde.getByLabel('Name').fill('Tunde (Saturday)')
  await tunde.getByLabel('Address').fill(payee)
  await tunde.getByLabel('Amount').fill('0.25')
  await expect(tunde.locator('.payee-who')).toBeVisible()
  // The rest from a file, which takes the empty strip's place.
  await deskPage.locator('.ponew input[type="file"]').setInputFiles({
    name: 'helpers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`name,address,amount\nNew helper,${noTrust},0.10\n`),
  })
  await expect(deskPage.locator('.payee')).toHaveCount(2)
  await expect(deskPage.locator('.payee').nth(1).getByLabel('Name')).toHaveValue('New helper')
  await expect(deskPage.locator('.payee-note')).toContainText('no Stellar account')
  await expect(deskPage.locator('.ponew-total')).toContainText('2 people')
  await expect(deskPage.locator('.ponew-total strong')).toHaveText('$0.35')
  await deskPage.screenshot({ path: `${SHOTS}/payout-new-1440.png`, fullPage: true })
  await deskPage.getByRole('button', { name: 'Check and pay' }).click()
  await expect(deskPage.locator('.podoc-status')).toHaveText('Not sent')
  await deskPage.screenshot({ path: `${SHOTS}/payout-draft-1440.png`, fullPage: true })
  // Made at the desk, signed on the phone that holds the passkey.
  await keys.goto(deskPage.url().replace(/^https?:\/\/[^/]+/, ''))
  await expect(keys.locator('.podoc-status')).toHaveText('Not sent')
  await keys.locator('.podoc-send').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await keys.screenshot({ path: `${SHOTS}/payout-send-390.png` })
  await swipe(keys, keys.locator('.podoc-send'))
  await expect(keys.locator('.podoc-status')).toHaveText('Partly paid', { timeout: 120_000 })
  await expect(keys.locator('.podoc-result')).toHaveText(['Paid', 'Not paid'])
  await keys.evaluate(() => window.scrollTo(0, 0))
  await keys.screenshot({ path: `${SHOTS}/payout-paid-390.png`, fullPage: true })
  await deskPage.reload()
  await expect(deskPage.locator('.podoc-status')).toHaveText('Partly paid')
  await expect(deskPage.locator('.podoc-result')).toHaveText(['Paid', 'Not paid'])
  await expect(deskPage.locator('.podoc-note')).toContainText("can't hold USDC yet")
  const payoutTx = await deskPage
    .getByRole('link', { name: /See it on the chain/ })
    .getAttribute('href')
  recordTx(
    'webPayoutBatch',
    (payoutTx ?? '').split('/tx/')[1] ?? '',
    'owner pays a two-line batch by swipe: one paid, one refused (Phase 6 web gate)',
  )
  await deskPage.screenshot({ path: `${SHOTS}/payout-1440.png`, fullPage: true })
  await deskPage.goto('/dashboard/payouts')
  await expect(deskPage.locator('.payout-row')).toContainText('1 of 2 paid')
  await deskPage.screenshot({ path: `${SHOTS}/payouts-1440.png`, fullPage: true })

  // ---- Cash out to a Nigerian bank (sandbox provider: made-up rate, no money moves) ----
  await deskPage.getByRole('link', { name: 'Cash out to a bank' }).click()
  await deskPage.getByLabel('USDC to cash out').fill('10')
  await deskPage.getByLabel('Bank', { exact: true }).selectOption({ label: 'Access Bank' })
  await deskPage.getByLabel('Account number').fill('0690000031')
  await expect(deskPage.locator('.cashout-holder')).toHaveText('EXAMPLE NAME 0031')
  await expect(deskPage.locator('.cashout-quote strong')).toHaveText('₦15,400.00')
  await expect(
    deskPage.getByText('Preview: the rate is an example and no money moves yet.'),
  ).toBeVisible()
  await deskPage.screenshot({ path: `${SHOTS}/cash-out-1440.png`, fullPage: true })
  await deskPage.getByRole('button', { name: 'Cash out', exact: true }).click()
  await expect(deskPage.locator('.cashout-row')).toContainText('On its way · preview')
})
