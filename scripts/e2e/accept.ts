/**
 * Gate for Phase 3 (Accept). Against the live testnet and a real API process:
 *
 *  1. a business signs up (passkey account), registers, adds Swipe's invoicing key on-chain;
 *  2. intent A is created with an Idempotency-Key (a retry returns the same intent) and paid
 *     the Swipe way: the customer's passkey signs, the fee is sponsored, the registry settles;
 *  3. intent B is paid by a plain wallet with a plain USDC transfer to its muxed address;
 *  4. each settles exactly once, each fires exactly one webhook with a valid signature (the
 *     receiver fails the first attempt, so the retry path is exercised too);
 *  5. paying A again is refused (checkout says already paid; the registry refuses on-chain);
 *  6. a wrong-amount transfer to intent C does not settle it; a wrong-amount registry payment
 *     is refused on-chain.
 */
import '../lib/load-env.js'
import { createServer } from 'node:http'
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk'
import {
  addScopedKey,
  ChainRejected,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  friendbot,
  invokeAs,
  passkeyKit,
  preparePay,
  readInvoice,
  signForAccount,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe, SwipeError, verifyWebhook } from '@swipe/sdk'
import { startApi } from '../lib/api-process.js'
import { recordRejection, recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const step = (s: string) => console.log(`\n> ${s}`)
function check(ok: boolean, what: string): asserts ok {
  if (!ok) {
    console.error(`FAIL: ${what}`)
    cleanup()
    process.exit(1)
  }
  console.log(`  ok  ${what}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// --- a webhook receiver that refuses the first delivery of each event -----------------------
const received: { id: string; type: string; intent: string; verified: boolean }[] = []
const refusedOnce = new Set<string>()
let webhookSecret = ''
const hook = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  let verified = false
  let event: { id: string; type: string; data: { id: string } } | null = null
  try {
    event = await verifyWebhook(body, req.headers['swipe-signature'] as string, webhookSecret)
    verified = true
  } catch {}
  if (event && !refusedOnce.has(event.id)) {
    refusedOnce.add(event.id)
    res.writeHead(500).end('try again')
    return
  }
  if (event) received.push({ id: event.id, type: event.type, intent: event.data.id, verified })
  res.writeHead(verified ? 200 : 400).end()
})
await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r))
const hookUrl = `http://127.0.0.1:${(hook.address() as { port: number }).port}/hook`

const api = await startApi(8791)
function cleanup() {
  api.stop()
  hook.close()
}

const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
await ensureUsdc(sponsor, 100_000_000n)

step('a business signs up with a passkey and registers with Swipe')
const bizKit = passkeyKit(new VirtualPasskey())
const biz = await createPasskeyAccount(bizKit, `shop-${Date.now()}`, sponsor)
const reg = await Swipe.register(
  { name: 'Ada Bakery', account: biz.contractId, webhook_url: hookUrl },
  { baseUrl: api.url },
)
webhookSecret = reg.webhook_secret
const swipe = new Swipe({ apiKey: reg.api_key, baseUrl: api.url })
console.log(`  business ${biz.contractId}`)

step("the owner adds Swipe's invoicing key, limited to the invoice registry")
const rule = await addScopedKey(
  bizKit,
  reg.invoicing_key.rule.context.contract,
  reg.invoicing_key.public_key,
  reg.invoicing_key.rule.name,
  sponsor,
)
const activated = await swipe.business.activate(rule.ruleId)
check(activated.activated, `business activated with rule ${rule.ruleId}`)

step('a customer with a passkey account and some dollars')
const customerKit = passkeyKit(new VirtualPasskey())
const customer = await createPasskeyAccount(customerKit, `customer-${Date.now()}`, sponsor)
await transferFrom(sponsor, contracts.usdc, customer.contractId, 30_000_000n)

step('intent A, created twice with the same Idempotency-Key')
const product = await swipe.products.create({ name: 'Sourdough loaf', price: '1.25' })
const a1 = await swipe.paymentIntents.create(
  { items: [{ product_id: product.id, quantity: 2 }] },
  { idempotencyKey: 'order-A' },
)
const a2 = await swipe.paymentIntents.create(
  { items: [{ product_id: product.id, quantity: 2 }] },
  { idempotencyKey: 'order-A' },
)
check(a1.id === a2.id, 'retry with the same key returns the same intent')
check(a1.amount === '2.5', 'price comes from the catalogue: 2 x 1.25 = 2.50')

step('the customer pays A through checkout: passkey signs, fee sponsored')
const prepared = await swipe.checkout.prepare(a1.id, customer.contractId)
const unsigned = prepared.auth.map((x) => xdr.SorobanAuthorizationEntry.fromXdr(x, 'base64'))
const signed = await signForAccount(
  customerKit,
  customer.contractId,
  unsigned,
  prepared.latest_ledger + 60,
)
const submitted = await swipe.checkout.submit(a1.id, {
  func: prepared.func,
  auth: signed.map((e) => e.toXdr('base64')),
})
console.log(`  submitted ${submitted.hash}`)
const paidA = await swipe.paymentIntents.waitForPaid(a1.id)
check(
  paidA.status === 'paid' && paidA.paid_via === 'registry',
  'A is paid, read from the registry event',
)
check(paidA.paid_tx === submitted.hash, 'A is paid by the transaction we submitted')

step('intent B, paid from a plain wallet with a plain USDC transfer to its muxed address')
const wallet = Keypair.random()
await friendbot(wallet.publicKey())
await ensureUsdc(wallet, 30_000_000n)
const b = await swipe.paymentIntents.create({ amount: '0.75' }, { idempotencyKey: 'charge-B' })
console.log(`  pay to ${b.pay_to}`)
const plain = await invokeAs(wallet, contracts.usdc, 'transfer', [
  new Address(wallet.publicKey()).toScVal(),
  new Address(b.pay_to).toScVal(),
  nativeToScVal(BigInt(b.amount_units), { type: 'i128' }),
])
const paidB = await swipe.paymentIntents.waitForPaid(b.id)
check(
  paidB.status === 'paid' && paidB.paid_via === 'transfer',
  'B is paid, matched from the transfer event',
)
check(
  paidB.paid_tx === plain.hash && paidB.payer === wallet.publicKey(),
  'B records the wallet and its transaction',
)

step('exactly one webhook per payment, each with a valid signature')
for (let i = 0; i < 20 && received.length < 2; i++) await sleep(1000)
await sleep(5000) // room for any duplicate to show up
const forA = received.filter((r) => r.intent === a1.id)
const forB = received.filter((r) => r.intent === b.id)
check(
  forA.length === 1 && forB.length === 1,
  'one delivery each for A and B (after one refused attempt each)',
)
check(
  received.every((r) => r.verified && r.type === 'payment_intent.paid'),
  'signatures verify with the SDK',
)

step('paying A again is refused')
const replay = await swipe.checkout.prepare(a1.id, customer.contractId).catch((e: unknown) => e)
check(
  replay instanceof SwipeError && replay.code === 'already_paid',
  'checkout refuses: already paid',
)
const replayChain = await preparePay(
  customer.contractId,
  {
    merchant: biz.contractId,
    id: BigInt(a1.invoice_id),
    token: contracts.usdc,
    amount: BigInt(a1.amount_units),
  },
  sponsor.publicKey(),
).catch((e: unknown) => e)
check(
  replayChain instanceof ChainRejected && /NotOpen/.test(replayChain.message),
  'the registry refuses a second payment on-chain (NotOpen)',
)

step('a wrong amount does not settle')
const c = await swipe.paymentIntents.create({ amount: '0.60' }, { idempotencyKey: 'charge-C' })
const short = await invokeAs(wallet, contracts.usdc, 'transfer', [
  new Address(wallet.publicKey()).toScVal(),
  new Address(c.pay_to).toScVal(),
  nativeToScVal(BigInt(c.amount_units) - 1n, { type: 'i128' }),
])
let seen: { outcome: string }[] = []
for (let i = 0; i < 20 && seen.length === 0; i++) {
  await sleep(1000)
  seen = (await swipe.paymentIntents.payments(c.id)).data
}
check(seen[0]?.outcome === 'wrong_amount', 'the short transfer is recorded as wrong_amount')
check(
  (await swipe.paymentIntents.retrieve(c.id)).status === 'requires_payment',
  'C is still waiting for payment',
)
const wrongChain = await preparePay(
  customer.contractId,
  {
    merchant: biz.contractId,
    id: BigInt(c.invoice_id),
    token: contracts.usdc,
    amount: BigInt(c.amount_units) + 1n,
  },
  sponsor.publicKey(),
).catch((e: unknown) => e)
check(
  wrongChain instanceof ChainRejected && /WrongAmount/.test(wrongChain.message),
  'the registry refuses a wrong amount on-chain (WrongAmount)',
)

step('B was closed in the registry so it cannot also be paid there')
let closed = ''
for (let i = 0; i < 20 && closed !== 'Cancelled'; i++) {
  closed = (await readInvoice(biz.contractId, BigInt(b.invoice_id), sponsor.publicKey())).status
  if (closed !== 'Cancelled') await sleep(1000)
}
check(closed === 'Cancelled', 'registry invoice for B is Cancelled')

recordTx(
  'acceptCheckoutPay',
  submitted.hash,
  `checkout: passkey account pays intent A through the registry (fee sponsored)`,
)
recordTx(
  'acceptPlainTransfer',
  plain.hash,
  `plain wallet pays intent B by USDC transfer to its muxed address ${b.pay_to}`,
)
recordTx(
  'acceptWrongAmountTransfer',
  short.hash,
  `plain wallet sends 1 unit short to intent C; Swipe records wrong_amount and does not settle`,
)
recordTx(
  'invoicingKeyRule',
  rule.tx.hash,
  `business adds Swipe's invoicing key as a rule scoped to the invoice registry`,
)
recordRejection('replayPayment', {
  what: 'paying an already-paid invoice through the registry',
  reason: 'Error(Contract, #3) NotOpen',
})
recordRejection('wrongAmountPayment', {
  what: 'paying an invoice with the wrong amount through the registry',
  reason: 'Error(Contract, #5) WrongAmount',
})

step('four charges at the same moment')
const began = Date.now()
const together = await Promise.all(
  [1, 2, 3, 4].map((n) =>
    swipe.paymentIntents.create({ amount: `0.0${n}` }, { idempotencyKey: `together-${n}` }),
  ),
)
check(new Set(together.map((t) => t.pay_to)).size === 4, 'each gets its own invoice on the chain')
console.log(`  all four in ${((Date.now() - began) / 1000).toFixed(1)}s`)

console.log(`\naccept: settled ${txUrl(submitted.hash)}\n        settled ${txUrl(plain.hash)}`)
cleanup()
process.exit(0)
