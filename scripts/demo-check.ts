/**
 * Uses a running `pnpm demo` the way a judge would, and fails if anything is off:
 *
 *   - the API's health endpoint and the web app answer;
 *   - the seeded bakery has its trading;
 *   - the bakery charges $1.50 with the CLI (`swipe charge --wait`); a first-time customer makes
 *     a passkey account, gets test dollars and pays; the CLI prints PAID with the transaction.
 *
 * `pnpm fresh-clone` runs it inside a brand-new clone.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { xdr } from '@stellar/stellar-sdk'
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

const { apiKey } = JSON.parse(readFileSync('data/demo.json', 'utf8')) as { apiKey: string }
const bakery = new Swipe({ apiKey, baseUrl: API_URL })
const [paid, invoices, payouts] = await Promise.all([
  bakery.paymentIntents.list({ status: 'paid' }),
  bakery.invoices.list(),
  bakery.payouts.list(),
])
check(
  paid.data.length >= 4 && invoices.data.length === 2 && payouts.data[0]?.paid_count === 1,
  "Ada's Bakery has its paid charges, two invoices and a payout",
)

// The bakery charges from its terminal. The link is the first line on stdout.
const cli = spawn('pnpm', ['--silent', 'swipe', 'charge', '1.50', '--for', 'Coffee', '--wait'], {
  env: { ...process.env, SWIPE_API_KEY: apiKey, SWIPE_API_URL: API_URL },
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
