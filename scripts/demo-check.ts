/**
 * Uses a running `pnpm demo` the way a judge would, and fails if anything is off:
 *
 *   - the API's health endpoint and the web app answer;
 *   - the example shop takes an order;
 *   - the seeded bakery has its trading;
 *   - the bakery bills a customer, drafts a payout and reads its keys and takings from the CLI;
 *   - the bakery charges $1.50 with the CLI (`swipe charge --wait`); a first-time customer makes
 *     a passkey account, gets test dollars and pays; the CLI prints PAID with the transaction.
 *
 * `pnpm fresh-clone` runs it inside a brand-new clone.
 */
import { execFile, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { Keypair, xdr } from '@stellar/stellar-sdk'
import { createPasskeyAccount, passkeyKit, signForAccount, VirtualPasskey } from '@swipe/chain'
import { Swipe } from '@swipe/sdk'
import './lib/load-env.js'
import { testnetKey } from './lib/env.js'

const API_URL = `http://localhost:${process.env.DEMO_API_PORT ?? 8787}`
const WEB_URL = `http://localhost:${process.env.DEMO_WEB_PORT ?? 3000}`

function check(ok: unknown, what: string): asserts ok {
  if (!ok) {
    console.error(`demo-check: FAIL: ${what}`)
    process.exit(1)
  }
  console.log(`demo-check: ${what}`)
}

const health = (await (await fetch(`${API_URL}/health`)).json()) as { ok?: boolean }
check(health.ok, 'the API is healthy')
check((await fetch(`${WEB_URL}/`)).ok, 'the web app answers')
const store = `http://localhost:${process.env.DEMO_STORE_PORT ?? 4100}`
const order = (await (
  await fetch(`${store}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ product: 'mug' }),
  })
).json()) as { checkout_url?: string }
check(
  order.checkout_url && (await fetch(order.checkout_url)).ok,
  'the example shop takes an order and its checkout opens',
)
const card = await fetch(order.checkout_url.replace('/pay/', '/card/pay/'), { redirect: 'manual' })
check(
  card.status === 200 && card.headers.get('content-type') === 'image/png',
  'the payment has a picture of its own for chat apps',
)

const { apiKey } = JSON.parse(readFileSync('data/demo.json', 'utf8')) as { apiKey: string }
const bakery = new Swipe({ apiKey, baseUrl: API_URL })
const [paid, invoices, payouts] = await Promise.all([
  bakery.paymentIntents.list({ status: 'paid' }),
  bakery.invoices.list(),
  bakery.payouts.list(),
])
check(
  paid.data.length >= 4 &&
    invoices.data.length >= 2 &&
    payouts.data.some((p) => p.paid_count === 1),
  "Ada's Bakery has its paid charges, two invoices and a payout",
)

// The rest of the business commands, each answered with the API's own JSON.
const cliEnv = { ...process.env, SWIPE_API_KEY: apiKey, SWIPE_API_URL: API_URL }
const execFileAsync = promisify(execFile)
async function swipe<T>(...args: string[]): Promise<T> {
  const cmd = ['--silent', 'swipe', ...args, '--json']
  // Not the sync version: that would block this process while the servers close idle connections.
  const { stdout } = await execFileAsync('pnpm', cmd, { env: cliEnv }).catch((e) => {
    console.error(`demo-check: FAIL: swipe ${args[0]}: ${e.stderr}`)
    process.exit(1)
  })
  console.log(`demo-check: swipe ${args[0]}`)
  return JSON.parse(stdout) as T
}
const today = await swipe<{ summary: { all_time: { count: number } } }>('today')
check(
  today.summary.all_time.count >= paid.data.length,
  `  ${today.summary.all_time.count} payments so far`,
)
check(Array.isArray((await swipe<{ data: unknown[] }>('keys')).data), '  its keys')
const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
const bill = await swipe<{ number: string; amount: string }>(
  ...['invoice', '--to', 'Bisi', '--due', due, '--line', 'Cake, 2, 0.75'],
)
check(bill.amount === '1.5', `  ${bill.number} for $1.50`)
const cake = await swipe<{ id: string; url: string; paid_count: number }>(
  ...['link', 'Birthday cake', '--amount', '30', '--id', 'demo-check-cake'],
)
const links = await swipe<{ id: string }[]>('links')
check(
  /\/l\/birthday-cake-/.test(cake.url) && links.some((l) => l.id === cake.id),
  `  a payment link at ${cake.url}`,
)
const csv = join(mkdtempSync(join(tmpdir(), 'swipe-check-')), 'staff.csv')
const helper = Keypair.random().publicKey()
writeFileSync(csv, `address,amount,note\n${helper},0.25,Helper\n`)
const draft = await swipe<{ status: string; line_count: number; dashboard_url: string }>(
  'payout',
  csv,
)
check(draft.status === 'draft' && draft.line_count === 1, `  drafted, for the owner to sign`)
check((await fetch(draft.dashboard_url)).ok, '  its dashboard page opens')

// The bakery charges from its terminal. The link is the first line on stdout.
const cli = spawn('pnpm', ['--silent', 'swipe', 'charge', '1.50', '--for', 'Coffee', '--wait'], {
  env: cliEnv,
  stdio: ['ignore', 'pipe', 'inherit'],
})
process.on('exit', () => cli.kill())
const exited = new Promise<number | null>((r) => cli.on('exit', r))
const lines = createInterface({ input: cli.stdout })[Symbol.asyncIterator]()
const link = (await lines.next()).value ?? ''
check(link.startsWith(`${WEB_URL}/pay/`), `the CLI made a payment link: ${link}`)
check((await fetch(link)).ok, 'the checkout page opens')
const intent = new URL(link).pathname.split('/').pop() ?? ''

const kit = passkeyKit(new VirtualPasskey())
const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
const customer = await createPasskeyAccount(kit, `first-timer-${Date.now()}`, sponsor)
const faucet = await fetch(`${API_URL}/v1/faucet`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ account: customer.contractId }),
})
check(faucet.ok, 'a first-time customer made a passkey account and got test dollars')

const call = await bakery.checkout.prepare(intent, customer.contractId)
const signed = await signForAccount(
  kit,
  customer.contractId,
  call.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  call.latest_ledger + 60,
)
await bakery.checkout.submit(intent, {
  func: call.func,
  auth: signed.map((e) => e.toXdr('base64')),
})
const last = (await lines.next()).value ?? ''
check(last.startsWith('PAID $1.50'), `the CLI says: ${last}`)
check((await exited) === 0, 'and exits cleanly')
process.exit(0)
