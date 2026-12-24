/**
 * Gate for Phase 6: money moving between people, against the live testnet and the real API.
 *
 *   - an invoice with lines is made; the person billed makes a 24-hour link and someone else
 *     pays it with a passkey; the invoice reads paid from the chain;
 *   - a batch payout from a CSV: one passkey signature through Swipe's relay pays the line that
 *     can receive USDC and is refused for the one that can't; each line's result is read from
 *     the payout-batch contract's events, and balances on the chain agree;
 *   - the contract refuses to run the same batch id twice;
 *   - a customer pays a charge in naira (the bank side is practice here): once the naira is
 *     final, Swipe pays the business the exact dollars on the chain, once;
 *   - money is added from another coin (practice on the coin side): the account gets the exact
 *     dollars, and the chain refuses to pay the same top-up twice;
 *   - the owner sends money on, signed with their passkey, and only where someone is;
 *   - a naira cash-out runs through the off-ramp provider (the sandbox here: no money moves).
 */
import '../lib/load-env.js'
import { Keypair, xdr } from '@stellar/stellar-sdk'
import {
  addScopedKey,
  ChainRejected,
  contracts,
  createPasskeyAccount,
  creditOnce,
  ensureUsdc,
  isSend,
  passkeyKit,
  preparePayout,
  signForAccount,
  tokenBalance,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe } from '@swipe/sdk'
import { batchOf } from '../../apps/api/src/topup/worker.js'
import { startApi } from '../lib/api-process.js'
import { recordRejection, recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const step = (s: string) => console.log(`\n> ${s}`)
function check(ok: boolean, what: string): asserts ok {
  if (!ok) {
    console.error(`FAIL: ${what}`)
    api.stop()
    process.exit(1)
  }
  console.log(`  ok  ${what}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const api = await startApi(8793)
const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
await ensureUsdc(sponsor, 60_000_000n)

step('a business with a passkey account, registered with Swipe, holding $3.00')
const bizKit = passkeyKit(new VirtualPasskey())
const biz = await createPasskeyAccount(bizKit, `move-${Date.now()}`, sponsor)
const reg = await Swipe.register(
  { name: 'Ada Bakery', account: biz.contractId },
  { baseUrl: api.url },
)
const rule = await addScopedKey(
  bizKit,
  reg.invoicing_key.rule.context.contract,
  reg.invoicing_key.public_key,
  reg.invoicing_key.rule.name,
  sponsor,
)
const swipe = new Swipe({ apiKey: reg.api_key, baseUrl: api.url })
await swipe.business.activate(rule.ruleId)
await transferFrom(sponsor, contracts.usdc, biz.contractId, 30_000_000n)
console.log(`  business ${biz.contractId}`)

/** The API with the business's key. Throws with the API's words on any error. */
async function call<T>(path: string, init: { method?: string; json?: unknown; key?: string } = {}) {
  const res = await fetch(`${api.url}${path}`, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers: {
      authorization: `Bearer ${reg.api_key}`,
      'content-type': 'application/json',
      ...(init.key ? { 'idempotency-key': init.key } : {}),
    },
    body: init.json === undefined ? undefined : JSON.stringify(init.json),
  })
  const body = (await res.json()) as T & { error?: { message: string } }
  if (!res.ok) throw new Error(`${path}: ${res.status} ${body.error?.message}`)
  return body
}
/** The public API, as a payer's browser calls it. */
async function anon<T>(path: string, json?: unknown) {
  const res = await fetch(`${api.url}${path}`, {
    method: json === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

// ---------------------------------------------------------------------------------------------
step('an invoice: two lines, due in a week')
type Invoice = {
  id: string
  number: string
  status: string
  amount: string
  payment_intent: string
}
const due = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
const inv = await call<Invoice>('/v1/invoices', {
  key: `inv-${Date.now()}`,
  json: {
    customer: { name: 'Kola Foods', email: 'accounts@kola.example' },
    lines: [
      { description: 'Sourdough, wholesale', quantity: 4, unit_amount: '0.25' },
      { description: 'Delivery', quantity: 1, unit_amount: '0.10' },
    ],
    due_date: due,
  },
})
check(inv.amount === '1.1' && inv.status === 'open', `${inv.number} is open for $1.10`)

step('the person billed asks someone else to pay: a 24-hour link')
const link = await anon<{ id: string; expires_at: string }>(
  `/v1/checkout/${inv.payment_intent}/pay_links`,
  { from_name: 'Kola', note: 'Uncle, could you cover the bread?' },
)
const hours = (Date.parse(link.expires_at) - Date.now()) / 3_600_000
check(hours > 23.9 && hours <= 24, 'the link lasts 24 hours')
const opened = await anon<{ status: string; from_name: string; checkout: string | null }>(
  `/v1/pay_links/${link.id}`,
)
check(
  opened.status === 'active' && opened.checkout === inv.payment_intent,
  'the link opens this invoice’s checkout',
)

step('the relative pays it with their own passkey account, fee sponsored')
const payerKit = passkeyKit(new VirtualPasskey())
const payer = await createPasskeyAccount(payerKit, `uncle-${Date.now()}`, sponsor)
await transferFrom(sponsor, contracts.usdc, payer.contractId, 20_000_000n)
const prepared = await swipe.checkout.prepare(inv.payment_intent, payer.contractId)
const signed = await signForAccount(
  payerKit,
  payer.contractId,
  prepared.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  prepared.latest_ledger + 60,
)
const paidTx = await swipe.checkout.submit(inv.payment_intent, {
  func: prepared.func,
  auth: signed.map((e) => e.toXdr('base64')),
})
const paid = await swipe.paymentIntents.waitForPaid(inv.payment_intent)
check(paid.payer === payer.contractId, 'paid from the relative’s account')
const after = await call<Invoice & { pay_links: { status: string }[] }>(`/v1/invoices/${inv.id}`)
check(after.status === 'paid', `${inv.number} reads paid`)
check(after.pay_links[0]?.status === 'paid', 'and so does the link that was used')
recordTx(
  'moveInvoicePaid',
  paidTx.hash,
  'invoice paid by someone else through a 24h link (Phase 6 gate)',
)
console.log(`  ${txUrl(paidTx.hash)}`)

// ---------------------------------------------------------------------------------------------
step('a payout from a CSV: one payee who can take USDC, one brand-new address that can’t')
type Payout = {
  id: string
  batch: number
  status: string
  paid_count: number
  failed_count: number
  lines: { result: string | null }[]
  tx: string | null
}
const noTrust = Keypair.random().publicKey()
const draft = await call<Payout>('/v1/payouts', {
  json: {
    name: 'Weekend helpers',
    csv: `address,amount,note\n${payer.contractId},0.40,Tunde\n${noTrust},0.15,New helper`,
  },
})
check(draft.status === 'draft' && draft.lines.length === 2, `payout ${draft.batch} drafted`)
const before = {
  biz: await tokenBalance(contracts.usdc, biz.contractId, sponsor.publicKey()),
  payee: await tokenBalance(contracts.usdc, payer.contractId, sponsor.publicKey()),
}

step('the owner signs it once with the passkey; Swipe’s relay submits it')
const call1 = await call<{ func: string; auth: string[]; latest_ledger: number }>(
  `/v1/payouts/${draft.id}/prepare`,
  { method: 'POST' },
)
const ownerSigned = await signForAccount(
  bizKit,
  biz.contractId,
  call1.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  call1.latest_ledger + 60,
)
const relayed = await anon<{ hash: string; kind: string }>('/v1/relay', {
  func: call1.func,
  auth: ownerSigned.map((e) => e.toXdr('base64')),
})
check(relayed.kind === 'payout', 'the relay sponsors it as a payout')
let settled = await call<Payout>(`/v1/payouts/${draft.id}/sent`, { json: { tx: relayed.hash } })
for (let i = 0; i < 20 && settled.status !== 'settled'; i++) {
  await sleep(1500)
  settled = await call<Payout>(`/v1/payouts/${draft.id}`)
}
check(settled.status === 'settled', 'every line’s result is read from the chain')
check(
  settled.lines[0]?.result === 'paid' && settled.lines[1]?.result === 'failed',
  'line 1 paid, line 2 refused (no USDC trustline)',
)
const now = {
  biz: await tokenBalance(contracts.usdc, biz.contractId, sponsor.publicKey()),
  payee: await tokenBalance(contracts.usdc, payer.contractId, sponsor.publicKey()),
}
check(now.payee - before.payee === 4_000_000n, 'the payee holds $0.40 more on the chain')
check(
  before.biz - now.biz === 4_000_000n,
  'the business paid exactly $0.40: the refused line’s $0.15 never left',
)
recordTx(
  'movePayoutBatch',
  relayed.hash,
  'batch payout: one line paid, one refused, one signature (Phase 6 gate)',
)
console.log(`  ${txUrl(relayed.hash)}`)

step('the same batch id can’t run twice')
const again = await fetch(`${api.url}/v1/payouts/${draft.id}/prepare`, {
  method: 'POST',
  headers: { authorization: `Bearer ${reg.api_key}` },
})
check(again.status === 409, 'Swipe won’t prepare a sent payout again')
try {
  await preparePayout(
    biz.contractId,
    BigInt(draft.batch),
    contracts.usdc,
    [{ to: payer.contractId, amount: 4_000_000n, reference: 0n }],
    sponsor.publicKey(),
  )
  check(false, 'the contract refuses a replayed batch')
} catch (err) {
  const said = err instanceof ChainRejected ? err.message : String(err)
  check(/Error\(Contract, #1\)/.test(said), 'the contract refuses it too: AlreadyRun (#1)')
  recordRejection('movePayoutReplay', {
    what: 'the same payout batch id submitted again (simulation)',
    reason: 'payout-batch AlreadyRun (Error(Contract, #1))',
  })
}

// ---------------------------------------------------------------------------------------------
step('a customer pays a $0.75 charge in naira, and the business gets dollars')
type Naira = {
  id: string
  status: string
  live: boolean
  ngn: string
  bank: { name: string; account_number: string }
  settle_tx: string | null
}
const sale = await call<{ id: string }>('/v1/payment_intents', {
  key: `naira-${Date.now()}`,
  json: { amount: '0.75', description: 'Paid in naira' },
})
const held = () => tokenBalance(contracts.usdc, biz.contractId, sponsor.publicKey())
const heldBefore = await held()
const account = await call<Naira>(`/v1/checkout/${sale.id}/naira`, { json: {} })
console.log(`  send ₦${account.ngn} to ${account.bank.name} ${account.bank.account_number}`)
check(
  account.status === 'waiting' && !account.live,
  'a one-time account opens; no real naira moves',
)
const sameOne = await call<Naira>(`/v1/checkout/${sale.id}/naira`, { json: {} })
check(sameOne.id === account.id, 'asking again gives the same account')
await call<Naira>(`/v1/naira/${account.id}/simulate`, { json: {} })
let paying = account
for (let i = 0; i < 60 && paying.status !== 'settled'; i++) {
  await sleep(1000)
  paying = await call<Naira>(`/v1/naira/${account.id}`)
}
check(
  paying.status === 'settled' && paying.settle_tx !== null,
  'the naira arrived and Swipe paid the charge',
)
let bought = { status: '', naira: null as { ngn: string } | null }
for (let i = 0; i < 30 && bought.status !== 'paid'; i++) {
  bought = await call<typeof bought>(`/v1/payment_intents/${sale.id}`)
  await sleep(1000)
}
check(
  bought.status === 'paid' && bought.naira?.ngn === account.ngn,
  'the charge reads paid, in naira',
)
check((await held()) - heldBefore === 7_500_000n, 'the business holds exactly $0.75 more')
recordTx(
  'moveNairaPaid',
  paying.settle_tx,
  'a charge paid in naira (practice bank side), settled to the business in USDC (Phase 6 gate)',
)
console.log(`  ${txUrl(paying.settle_tx)}`)

// ---------------------------------------------------------------------------------------------
step('adding money: $2 of Solana becomes $2 in the account, once')
type Topup = { id: string; status: string; live: boolean; send: string; credit_tx: string | null }
const list = await call<{ data: { id: string; symbol: string; chain: string }[] }>(
  '/v1/topups/coins',
)
const sol = list.data.find((x) => x.symbol === 'SOL' && x.chain === 'Solana')
check(sol !== undefined, `${list.data.length} coins to choose from, Solana among them`)
const beforeTopup = await held()
const topup = await call<Topup>('/v1/topups', {
  json: { method: 'crypto', account: biz.contractId, amount: '2', coin: sol.id },
})
console.log(`  send ${topup.send} SOL`)
check(topup.status === 'waiting' && !topup.live, 'a one-time address opens; no real coins move')
await call<Topup>(`/v1/topups/${topup.id}/simulate`, { json: {} })
let adding = topup
for (let i = 0; i < 60 && adding.status !== 'credited'; i++) {
  await sleep(1000)
  adding = await call<Topup>(`/v1/topups/${topup.id}`)
}
check(adding.status === 'credited' && adding.credit_tx !== null, 'the account is credited')
check((await held()) - beforeTopup === 20_000_000n, 'it holds exactly $2.00 more')
const twice = await creditOnce(sponsor, batchOf(topup.id), biz.contractId, 20_000_000n)
check(twice.credited && twice.hash === null, 'paying the same top-up again is refused by the chain')
check((await held()) - beforeTopup === 20_000_000n, 'and the account still holds just $2.00 more')
recordTx(
  'moveTopup',
  adding.credit_tx,
  'a top-up (practice coin side) credited to an account in USDC, once (Phase 6 gate)',
)
console.log(`  ${txUrl(adding.credit_tx)}`)

// ---------------------------------------------------------------------------------------------
step('the owner sends $0.30 to someone, signed with their passkey')
const heldBySome = () => tokenBalance(contracts.usdc, payer.contractId, sponsor.publicKey())
const [shopHad, theyHad] = [await held(), await heldBySome()]
const terms = { from: biz.contractId, to: payer.contractId, amount: 3_000_000n }
const prep = await call<{ func: string; auth: string[]; latest_ledger: number }>(
  '/v1/sends/prepare',
  { json: { account: terms.from, to: terms.to, amount: '0.30' } },
)
const sendFunc = xdr.HostFunction.fromXdr(prep.func, 'base64')
const sendAuth = prep.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
check(isSend(sendFunc, sendAuth, terms), 'what comes back to sign is exactly that send')
check(!isSend(sendFunc, sendAuth, { ...terms, amount: 3_000_001n }), 'and no other amount')
const sendSigned = await signForAccount(bizKit, terms.from, sendAuth, prep.latest_ledger + 60)
const carried = await call<{ hash: string }>('/v1/relay', {
  json: { func: prep.func, auth: sendSigned.map((e) => e.toXdr('base64')) },
})
check((await heldBySome()) - theyHad === 3_000_000n, 'they hold $0.30 more')
check(shopHad - (await held()) === 3_000_000n, 'the shop holds $0.30 less, and paid no fee')
const nowhere = await fetch(`${api.url}/v1/sends/prepare`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    account: terms.from,
    to: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
    amount: '0.30',
  }),
})
check(nowhere.status === 422, 'a send to an address where nobody is gets refused')
recordTx('moveSend', carried.hash, 'the owner sends USDC to another account (Phase 6 gate)')
console.log(`  ${txUrl(carried.hash)}`)

// ---------------------------------------------------------------------------------------------
step('a naira cash-out through the off-ramp provider')
const provider = await call<{ name: string; live: boolean }>('/v1/cash_outs/provider')
console.log(`  provider: ${provider.name}${provider.live ? '' : ' (no money moves)'}`)
const who = await call<{ account_name: string }>('/v1/cash_outs/resolve', {
  json: { bank_code: '044', account_number: '0690000031' },
})
check(who.account_name.length > 0, `the account holder is named: ${who.account_name}`)
const quote = await call<{ ngn: string; rate: string }>('/v1/cash_outs/quote', {
  json: { amount: '1' },
})
check(Number(quote.ngn) > 100, `$1 quotes ₦${quote.ngn} at ₦${quote.rate}`)
const co = await call<{ id: string; state: string; live: boolean }>('/v1/cash_outs', {
  key: `co-${Date.now()}`,
  json: { amount: '1', bank_code: '044', account_number: '0690000031' },
})
check(co.state === 'processing' || co.state === 'awaiting_deposit', `cash-out ${co.id} started`)
check(co.live === provider.live, 'it says whether real money moved')

api.stop()
console.log('\nmove: passed')
