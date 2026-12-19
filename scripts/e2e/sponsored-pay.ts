/**
 * Gate for Phase 2. A brand-new customer signs up with a passkey, holds zero XLM, and pays a
 * real invoice through the invoice registry. Someone else pays every network fee.
 *
 * Checks, against the live testnet:
 *   - the new account holds 0 XLM before and after paying;
 *   - the invoice is Paid on-chain, with this account as payer;
 *   - the business received exactly the invoice amount in Circle testnet USDC.
 * Prints the payment's transaction hash and records it in DEPLOYMENTS.json.
 */
import '../lib/load-env.js'
import { randomBytes } from 'node:crypto'
import { Keypair } from '@stellar/stellar-sdk'
import {
  contracts,
  createInvoice,
  createPasskeyAccount,
  ensureUsdc,
  friendbot,
  passkeyKit,
  preparePay,
  readInvoice,
  signForAccount,
  submitSponsored,
  tokenBalance,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const PRICE = 12_500_000n // 1.25 dollars: keep test value small
const step = (s: string) => console.log(`\n> ${s}`)
function check(ok: boolean, what: string) {
  if (!ok) {
    console.error(`FAIL: ${what}`)
    process.exit(1)
  }
  console.log(`  ok  ${what}`)
}

const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')

step('a business with a USDC account')
const merchant = Keypair.random()
await friendbot(merchant.publicKey())
await ensureUsdc(merchant, 0n) // opens the USDC trustline
console.log(`  business ${merchant.publicKey()}`)

step('the sponsor holds some real testnet USDC (bought on the testnet DEX)')
await ensureUsdc(sponsor, PRICE * 4n)

step('a new customer signs up with a passkey (no seed phrase, no XLM)')
const passkey = new VirtualPasskey()
const kit = passkeyKit(passkey)
const account = await createPasskeyAccount(kit, `customer-${Date.now()}`, sponsor)
console.log(`  account ${account.contractId}`)
console.log(`  deployed in ${account.deploy.hash} via ${account.deploy.route}`)
check(
  (await tokenBalance(contracts.xlm, account.contractId, sponsor.publicKey())) === 0n,
  'new account holds 0 XLM',
)

step('someone gives the customer 1.25 USDC (dollars only, still no XLM)')
await transferFrom(sponsor, contracts.usdc, account.contractId, PRICE)

step('the business issues an invoice')
const id = randomBytes(8).readBigUInt64BE() & 0x7fff_ffff_ffff_ffffn
await createInvoice(merchant, { id, token: contracts.usdc, amount: PRICE })
console.log(`  invoice ${id} for ${PRICE} base units of USDC`)
const before = await tokenBalance(contracts.usdc, merchant.publicKey(), sponsor.publicKey())

step('the customer approves with their passkey; the fee is sponsored')
const terms = { merchant: merchant.publicKey(), id, token: contracts.usdc, amount: PRICE }
const call = await preparePay(account.contractId, terms, sponsor.publicKey())
const signed = await signForAccount(kit, account.contractId, call.auth, call.latestLedger + 60)
const paid = await submitSponsored(call.func, signed, sponsor)
console.log(`  paid in ${paid.hash} via ${paid.route}`)

step('read it back from the chain')
const invoice = await readInvoice(merchant.publicKey(), id, sponsor.publicKey())
check(invoice.status === 'Paid', 'invoice is Paid on-chain')
check(invoice.payer === account.contractId, 'payer is the passkey account')
const after = await tokenBalance(contracts.usdc, merchant.publicKey(), sponsor.publicKey())
check(after - before === PRICE, 'business received exactly the invoice amount in USDC')
check(
  (await tokenBalance(contracts.xlm, account.contractId, sponsor.publicKey())) === 0n,
  'customer still holds 0 XLM',
)

// Channels is the main route; a run on our own sponsor is recorded separately.
const suffix = paid.route === 'channels' ? '' : 'OwnSponsor'
recordTx(
  `passkeyAccountDeploy${suffix}`,
  account.deploy.hash,
  `deploy a passkey smart account (${account.contractId}), fee sponsored via ${account.deploy.route}`,
)
recordTx(
  `sponsoredPay${suffix}`,
  paid.hash,
  `zero-XLM passkey account pays invoice ${id} through the registry, fee sponsored via ${paid.route}`,
)

console.log(`\nsponsored payment: ${paid.hash}\n${txUrl(paid.hash)}`)
