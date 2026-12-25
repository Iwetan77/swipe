/**
 * `pnpm host:check <address>`: is the live site really working? Against a hosted Swipe:
 *
 *   - the API is healthy, on testnet, and its watcher is following the chain;
 *   - the web app answers, reaches that API, and never says where it runs;
 *   - a new business charges $1 in a look of its own, a new customer gets test dollars and pays through the web app's
 *     own address, and the charge turns paid from the chain.
 *
 * It leaves that one business and payment behind. The passkeys are software ones, so it proves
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

const sponsor = Keypair.random()
await friendbot(sponsor.publicKey())
const ownerKit = passkeyKit(new VirtualPasskey())
const owner = await createPasskeyAccount(ownerKit, `check-${Date.now()}`, sponsor)
const reg = await Swipe.register(
  { name: 'Live check', account: owner.contractId },
  { baseUrl: api },
)
const { rule } = reg.invoicing_key
const added = await addScopedKey(
  ownerKit,
  rule.context.contract,
  reg.invoicing_key.public_key,
  rule.name,
  sponsor,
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

const kit = passkeyKit(new VirtualPasskey())
const customer = await createPasskeyAccount(kit, `payer-${Date.now()}`, sponsor)
const post = async <T>(path: string, body: unknown): Promise<T> => {
  const res = await fetch(`${proxy}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  check(res.ok, `POST ${path.replace(charge.id, '…')}${res.ok ? '' : `: ${res.status} ${text}`}`)
  return JSON.parse(text) as T
}
await post('/v1/faucet', { account: customer.contractId })
const call = await post<{ func: string; auth: string[]; latest_ledger: number }>(
  `/v1/checkout/${charge.id}/prepare`,
  { payer: customer.contractId },
)
const signed = await signForAccount(
  kit,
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
console.log('\nhost:check: the live site takes payments')
