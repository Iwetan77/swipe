/**
 * `pnpm demo`: Swipe on testnet on this machine, with a business that already has a day's
 * trading in it.
 *
 *   1. makes .env and the testnet deployer and sponsor keys if they're missing (Friendbot);
 *   2. builds the web app, starts the API (database in data/demo.db) and the web app;
 *   3. the first time only: seeds "Ada's Bakery". Its owner is a passkey account on testnet; a
 *      customer pays three charges by passkey, one invoice is paid and one is open, and a
 *      payout pays one person and is refused for another. Every one is a real testnet
 *      transaction. A naira cash-out goes through the sandbox provider (no money moves);
 *   4. opens the example shop (examples/shop) with a business of its own, taking payments through
 *      this Swipe;
 *   5. prints where to look, and the bakery's key to sign in with.
 *
 * The bakery's owner passkey lives in this script, not in your browser, so its keys and
 * payouts can't be signed from the dashboard. Make your own business at /start to try those
 * with your device's passkey.
 */
import './lib/load-env.js'
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { Keypair, xdr } from '@stellar/stellar-sdk'
import {
  addScopedKey,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  passkeyKit,
  signForAccount,
  transferFrom,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe } from '@swipe/sdk'
import { Hono } from 'hono'
import { NETWORK, testnetKey } from './lib/env.js'

const API_PORT = Number(process.env.DEMO_API_PORT ?? 8787)
const WEB_PORT = Number(process.env.DEMO_WEB_PORT ?? 3000)
const API_URL = `http://localhost:${API_PORT}`
const WEB_URL = `http://localhost:${WEB_PORT}`
const SHOP_PORT = Number(process.env.DEMO_SHOP_PORT ?? 8790)
const SHOP_URL = `http://localhost:${SHOP_PORT}`
const STORE_PORT = Number(process.env.DEMO_STORE_PORT ?? 4100)
const STORE_URL = `http://localhost:${STORE_PORT}`
const SEED_FILE = 'data/demo.json'
const say = (s: string) => console.log(`demo: ${s}`)

if (NETWORK() !== 'testnet') {
  console.error('demo: runs on testnet only (STELLAR_NETWORK=testnet).')
  process.exit(1)
}
mkdirSync('data', { recursive: true })

say('testnet keys')
const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
await testnetKey('SWIPE_DEPLOYER_SECRET')

// Another app on one of these ports would answer for ours, and the demo would point at it.
for (const [port, what] of [
  [API_PORT, 'DEMO_API_PORT'],
  [WEB_PORT, 'DEMO_WEB_PORT'],
  [SHOP_PORT, 'DEMO_SHOP_PORT'],
  [STORE_PORT, 'DEMO_STORE_PORT'],
] as const) {
  const taken = await fetch(`http://localhost:${port}/`).then(
    () => true,
    () => false,
  )
  if (!taken) continue
  console.error(`demo: something is already running on port ${port}. Stop it, or set ${what}.`)
  process.exit(1)
}

const children: ChildProcess[] = []
const stop = () => {
  for (const c of children) c.kill('SIGTERM')
}
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    stop()
    process.exit(0)
  })

const quiet = process.argv.includes('--verbose') ? 'inherit' : 'pipe'
function start(name: string, cmd: string, args: string[], env: Record<string, string>) {
  const child = spawn(cmd, args, {
    env: { ...process.env, ...env },
    stdio: ['ignore', quiet, quiet],
  })
  child.stderr?.on('data', (c: Buffer) => {
    const t = c.toString()
    if (/error/i.test(t)) process.stderr.write(`    [${name}] ${t}`)
  })
  children.push(child)
  return child
}
async function waitFor(url: string, what: string) {
  for (let i = 0; i < 240; i++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  stop()
  throw new Error(`${what} did not start on ${url}`)
}

if (!process.argv.includes('--no-build')) {
  say('building the web app (a minute or two)')
  const b = spawnSync('pnpm', ['--filter', '@swipe/web', 'build'], {
    stdio: quiet === 'inherit' ? 'inherit' : 'pipe',
    env: { ...process.env, API_URL },
  })
  if (b.status !== 0) {
    console.error(b.stderr?.toString().slice(-2000))
    process.exit(1)
  }
}

say(`starting the API on ${API_URL}`)
start('api', process.execPath, ['--import', 'tsx', 'apps/api/src/index.ts'], {
  API_PORT: String(API_PORT),
  API_URL,
  WEB_URL,
  DATABASE_PATH: 'data/demo.db',
})
await waitFor(`${API_URL}/health`, 'the API')

say(`starting the web app on ${WEB_URL}`)
start(
  'web',
  'pnpm',
  ['--filter', '@swipe/web', 'exec', 'next', 'start', '--port', String(WEB_PORT)],
  {
    API_URL,
    PORT: String(WEB_PORT),
  },
)
await waitFor(`${WEB_URL}/`, 'the web app')

type Seed = {
  apiKey: string
  account: string
  /** The example shop's business. */
  store?: { apiKey: string; webhookSecret: string }
}
let seed: Seed | null = existsSync(SEED_FILE)
  ? (JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed)
  : null
if (
  seed &&
  !(await fetch(`${API_URL}/v1/business`, { headers: { authorization: `Bearer ${seed.apiKey}` } }))
    .ok
)
  seed = null // the database was reset; seed again

if (!seed) {
  say("seeding Ada's Bakery on testnet (about two minutes, once)")
  try {
    seed = await seedBakery()
  } catch (err) {
    console.error(`demo: seeding failed: ${err instanceof Error ? err.message : err}`)
    stop()
    process.exit(1)
  }
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2))
}

if (!seed.store) {
  say('opening Corner Goods, the example shop (once)')
  try {
    const { reg } = await openBusiness('Corner Goods', `${STORE_URL}/webhooks/swipe`)
    seed.store = { apiKey: reg.api_key, webhookSecret: reg.webhook_secret }
  } catch (err) {
    console.error(`demo: Corner Goods failed: ${err instanceof Error ? err.message : err}`)
    stop()
    process.exit(1)
  }
  writeFileSync(SEED_FILE, JSON.stringify(seed, null, 2))
}
start('store', process.execPath, ['--import', 'tsx', 'examples/shop/server.ts'], {
  SWIPE_API_KEY: seed.store.apiKey,
  SWIPE_WEBHOOK_SECRET: seed.store.webhookSecret,
  SWIPE_URL: WEB_URL,
  SWIPE_API_URL: API_URL,
  PORT: String(STORE_PORT),
})
await waitFor(`${STORE_URL}/`, 'the example shop')

// The bakery sells its price list to agents: x402 routes a presenter's agent key can pay.
const bakery = new Swipe({ apiKey: seed.apiKey, baseUrl: API_URL })
const shop = new Hono()
shop.use('/prices', bakery.protect('GET /prices', '$0.05', { description: "Today's bread prices" }))
shop.use('/orders', bakery.protect('GET /orders', '$0.15', { description: 'Wholesale orders' }))
shop.get('/prices', (c) => c.json({ sourdough: '1.25', croissant: '0.80', coffee: '1.50' }))
shop.get('/orders', (c) => c.json({ kola_foods: 6, mama_put: 10 }))
const shopServer = serve({ fetch: shop.fetch, port: SHOP_PORT })
process.on('exit', () => shopServer.close())

console.log(`
Swipe is running on Stellar testnet.

  Web          ${WEB_URL}
  Charge       ${WEB_URL}/charge
  API          ${API_URL}
  A shop that uses Swipe  ${STORE_URL}

  Ada's Bakery (seeded): open ${WEB_URL}/start, open "Already have a Swipe business key?", paste
    ${seed.apiKey}

  Your own business: open ${WEB_URL}/start and make one with your device's passkey.
  Payments are testnet USDC; Swipe pays the network fees.

  From the terminal, as the bakery:
    export SWIPE_API_KEY=${seed.apiKey} SWIPE_API_URL=${API_URL}
    pnpm swipe charge 4.50 --for "Two meat pies" --wait

  For agents, the bakery sells over x402:
    ${SHOP_URL}/prices   $0.05
    ${SHOP_URL}/orders   $0.15
  Make an agent key in your business's Keys page, then:
    SWIPE_KEY=S... SWIPE_API_URL=${API_URL} pnpm swipe pay ${SHOP_URL}/prices

Ctrl-C stops it. The bakery stays in data/demo.db for next time.
`)

/** A business whose owner is a passkey account on testnet, ready to take payments. */
async function openBusiness(name: string, webhookUrl?: string) {
  const ownerKit = passkeyKit(new VirtualPasskey())
  const owner = await createPasskeyAccount(ownerKit, `${name}-${Date.now()}`, sponsor)
  const reg = await Swipe.register(
    { name, account: owner.contractId, webhook_url: webhookUrl },
    { baseUrl: API_URL },
  )
  const rule = await addScopedKey(
    ownerKit,
    reg.invoicing_key.rule.context.contract,
    reg.invoicing_key.public_key,
    reg.invoicing_key.rule.name,
    sponsor,
  )
  const swipe = new Swipe({ apiKey: reg.api_key, baseUrl: API_URL })
  await swipe.business.activate(rule.ruleId)
  return { reg, swipe, owner, ownerKit }
}

/** A day's trading for the bakery, every payment a real testnet transaction. */
async function seedBakery(): Promise<Seed> {
  // The customer spends $12.65 in all: three orders and an invoice.
  await ensureUsdc(sponsor, 300_000_000n)
  const { reg, swipe, owner, ownerKit } = await openBusiness("Ada's Bakery")
  await transferFrom(sponsor, contracts.usdc, owner.contractId, 10_000_000n)
  say('  business ready')

  const customerKit = passkeyKit(new VirtualPasskey())
  const customer = await createPasskeyAccount(customerKit, `customer-${Date.now()}`, sponsor)
  await transferFrom(sponsor, contracts.usdc, customer.contractId, 150_000_000n)

  const pay = async (intent: string) => {
    const p = await swipe.checkout.prepare(intent, customer.contractId)
    const signed = await signForAccount(
      customerKit,
      customer.contractId,
      p.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
      p.latest_ledger + 60,
    )
    await swipe.checkout.submit(intent, {
      func: p.func,
      auth: signed.map((e) => e.toXdr('base64')),
    })
    await swipe.paymentIntents.waitForPaid(intent)
  }

  const loaf = await swipe.products.create({ name: 'Sourdough loaf', price: '1.25' })
  const croissant = await swipe.products.create({ name: 'Croissant', price: '0.80' })
  const coffee = await swipe.products.create({ name: 'Coffee', price: '1.50' })
  const orders = [
    [{ product_id: loaf.id, quantity: 2 }],
    [
      { product_id: croissant.id, quantity: 3 },
      { product_id: coffee.id, quantity: 1 },
    ],
    [{ product_id: coffee.id, quantity: 2 }],
  ]
  for (const [i, items] of orders.entries()) {
    const intent = await swipe.paymentIntents.create(
      { items },
      { idempotencyKey: `demo-order-${i}` },
    )
    await pay(intent.id)
    say(`  charge ${i + 1} of 3 paid`)
  }

  const due = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const paidInvoice = await swipe.invoices.create(
    {
      customer: { name: 'Kola Foods', email: 'accounts@kola.example' },
      lines: [
        { description: 'Sourdough, wholesale', quantity: 6, unit_amount: '0.50' },
        { description: 'Delivery', quantity: 1, unit_amount: '0.25' },
      ],
      due_date: due(14),
      memo: 'Thanks, Kola!',
    },
    { idempotencyKey: 'demo-invoice-1' },
  )
  await pay(paidInvoice.payment_intent)
  await swipe.invoices.create(
    {
      customer: { name: 'Mama Put Canteen' },
      lines: [{ description: 'Bread for the week', quantity: 10, unit_amount: '0.45' }],
      due_date: due(7),
    },
    { idempotencyKey: 'demo-invoice-2' },
  )
  say('  invoices: one paid, one open')

  const payout = await swipe.payouts.create({
    name: 'Weekend helpers',
    // The second helper's address is brand new and can't hold USDC yet, so the chain refuses it.
    csv: `address,amount,note\n${customer.contractId},0.60,Tunde (Saturday)\n${Keypair.random().publicKey()},0.40,New helper`,
  })
  const call = await swipe.payouts.prepare(payout.id)
  const signed = await signForAccount(
    ownerKit,
    owner.contractId,
    call.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
    call.latest_ledger + 60,
  )
  const { hash } = await swipe.relay({
    func: call.func,
    auth: signed.map((e) => e.toXdr('base64')),
  })
  for (let i = 0; i < 20; i++) {
    const p = await swipe.payouts.sent(payout.id, hash)
    if (p.status === 'settled') break
    await new Promise((r) => setTimeout(r, 1500))
  }
  say('  payout: one paid, one refused')

  await swipe.cashOuts.create(
    { amount: '2', bank_code: '058', account_number: '0123456789' },
    { idempotencyKey: 'demo-cash-out-1' },
  )
  say('  cash-out started (sandbox: no money moves)')
  return { apiKey: reg.api_key, account: owner.contractId }
}
