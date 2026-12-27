/**
 * `pnpm host:check <address>`: is the live site really working? Against a hosted Swipe:
 *
 *   - the API is healthy, on testnet, and its watcher is following the chain;
 *   - the web app answers, reaches that API, and never says where it runs;
 *   - a new business charges $1 in a look of its own, a new customer gets test dollars and pays through the web app's
 *     own address, and the charge turns paid from the chain;
 *   - another customer pays with a coin (the practice side, where no real coins move), and the
 *     business gets exact dollars;
 *   - the business sends half of the first payment back, signed with its own passkey.
 *
 * It leaves that one business and its payments behind. The passkeys are software ones, so it proves
 * everything but a real fingerprint: try that by hand, on a phone.
 */
import { Keypair, xdr } from '@stellar/stellar-sdk'
import {
  addScopedKey,
  createPasskeyAccount,
  friendbot,
  passkeyKit,
  signForAccount,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe } from '@swipe/sdk'

const web = process.argv[2]?.replace(/\/$/, '')
if (!web) {
  console.error('pnpm host:check https://<your Swipe address>')
  process.exit(2)
}
// The API answers on the site's own address, for the SDK and the CLI as for the pages.
const api = web
function check(ok: unknown, what: string): asserts ok {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${what}`)
  if (!ok) process.exit(1)
}

const health = (await (await fetch(`${api}/health`)).json()) as {
  network?: string
  watching?: boolean
}
check(health.network === 'testnet' && health.watching, 'the API is up and follows testnet')
const page = await fetch(`${web}/`)
check(page.ok, 'the web app is up')
check(!/onrender\.com/.test(await page.text()), 'the page does not name the server behind it')
// Everything a browser does goes through the web app's own proxy, so this does too.
const proxy = `${web}/api/swipe`
const seen = (await (await fetch(`${proxy}/v1/network`)).json()) as { ready?: boolean }
check(seen.ready, 'the web app reaches the API')

/** A new account with a software passkey. Each brings its own sponsor, so two can be made at once. */
async function newAccount(name: string) {
  const sponsor = Keypair.random()
  await friendbot(sponsor.publicKey())
  const kit = passkeyKit(new VirtualPasskey())
  const { contractId } = await createPasskeyAccount(kit, `${name}-${Date.now()}`, sponsor)
  return { kit, contractId, sponsor }
}
const customerSoon = newAccount('payer')
const owner = await newAccount('check')
const reg = await Swipe.register(
  { name: 'Live check', account: owner.contractId },
  { baseUrl: api },
)
const { rule } = reg.invoicing_key
const added = await addScopedKey(
  owner.kit,
  rule.context.contract,
  reg.invoicing_key.public_key,
  rule.name,
  owner.sponsor,
)
const shop = new Swipe({ apiKey: reg.api_key, baseUrl: api })
await shop.business.activate(added.ruleId)
const look = { color: '#1f5a43', theme: 'light', radius: 10 } as const
const charge = await shop.paymentIntents.create(
  { amount: '1', description: 'Live check', appearance: look },
  { idempotencyKey: `check-${Date.now()}` },
)
check(charge.checkout_url.startsWith(`${web}/pay/`), `a charge: ${charge.checkout_url}`)
const checkout = await fetch(charge.checkout_url)
check(checkout.ok, 'its checkout opens')
check((await checkout.text()).includes(`--brand:${look.color}`), 'it wears the look the app chose')
const counter = await shop.paymentIntents.create(
  { amount: '1', description: 'Live check, at the counter' },
  { idempotencyKey: `counter-${Date.now()}` },
)
const ticket = await (await fetch(counter.checkout_url)).text()
check(ticket.includes('class="pay-ticket"'), 'a charge made in Swipe opens as the ticket')
await shop.paymentIntents.cancel(counter.id)

const customer = await customerSoon
const post = async <T>(path: string, body: unknown, key?: string): Promise<T> => {
  // The pages' own way in ignores keys, so a call with one goes to the public address.
  const res = await fetch(`${key ? api : proxy}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  const shown = path.replace(/(pi|cp|re|rf)_[0-9a-z]+/, '…')
  check(res.ok, `POST ${shown}${res.ok ? '' : `: ${res.status} ${text}`}`)
  return JSON.parse(text) as T
}
await post('/v1/faucet', { account: customer.contractId })
interface Call {
  func: string
  auth: string[]
  latest_ledger: number
}
const call = await post<Call>(`/v1/checkout/${charge.id}/prepare`, { payer: customer.contractId })
const signed = await signForAccount(
  customer.kit,
  customer.contractId,
  call.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  call.latest_ledger + 60,
)
await post(`/v1/checkout/${charge.id}/submit`, {
  func: call.func,
  auth: signed.map((e) => e.toXdr('base64')),
})
const paid = await shop.paymentIntents.waitForPaid(charge.id)
check(paid.status === 'paid' && paid.paid_tx, `paid: ${paid.paid_tx ? txUrl(paid.paid_tx) : ''}`)

const coins = (await (await fetch(`${proxy}/v1/topups/coins`)).json()) as {
  data: { id: string; symbol: string; chain: string }[]
}
const coin = coins.data[0]
check(coin, 'there are coins to pay with')
const byCoin = await shop.paymentIntents.create(
  { amount: '1', description: 'Live check, with a coin' },
  { idempotencyKey: `coin-${Date.now()}` },
)
const sending = await post<{ id: string; live: boolean }>(`/v1/checkout/${byCoin.id}/crypto`, {
  coin: coin.id,
})
check(!sending.live, 'no real coins move')
await post(`/v1/crypto/${sending.id}/simulate`, {})
const got = await shop.paymentIntents.waitForPaid(byCoin.id)
check(
  got.status === 'paid' && got.paid_tx,
  `paid with ${coin.symbol} on ${coin.chain}: ${got.paid_tx ? txUrl(got.paid_tx) : ''}`,
)

const asked = await shop.refunds.create(
  { payment_intent: charge.id, amount: '0.5', reason: 'Live check' },
  { idempotencyKey: `refund-${Date.now()}` },
)
check(asked.status === 'requested', 'a refund waits for its owner')
const back = await post<Call>(`/v1/refunds/${asked.id}/prepare`, {}, reg.api_key)
const approved = await signForAccount(
  owner.kit,
  owner.contractId,
  back.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  back.latest_ledger + 60,
)
await post(
  `/v1/refunds/${asked.id}/submit`,
  { func: back.func, auth: approved.map((e) => e.toXdr('base64')) },
  reg.api_key,
)
let refund = await shop.refunds.retrieve(asked.id)
for (let i = 0; i < 20 && refund.status === 'sending'; i++) {
  await new Promise((r) => setTimeout(r, 2000))
  refund = await shop.refunds.retrieve(asked.id)
}
check(refund.status === 'refunded' && refund.tx, `refunded: ${refund.tx ? txUrl(refund.tx) : ''}`)
check(
  Number((await shop.paymentIntents.retrieve(charge.id)).amount_refunded) === 0.5,
  'the payment shows half of it went back',
)
console.log('\nhost:check: the live site takes payments, in dollars and coins, and sends them back')
