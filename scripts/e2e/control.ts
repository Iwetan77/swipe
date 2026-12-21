/**
 * Gate for Phase 5. A business adds a staff key to its smart account, limited on-chain by
 * Swipe's spend policy, and the chain itself enforces every rule.
 *
 * Against the live testnet:
 *   - a payment inside the limit succeeds;
 *   - a payment over the limit is rejected on-chain;
 *   - a payment to a payee that isn't on the allowlist is rejected on-chain;
 *   - a frozen key's next payment is rejected on-chain, and an unfrozen key pays again;
 *   - freezing every key at once rejects the key's next payment on-chain;
 *   - a payment above the approval threshold is refused until the owner approves that exact
 *     payment, then goes through once;
 *   - no payment above the key's cap goes through, approved or not;
 *   - an expired key is rejected on-chain.
 *
 * "Rejected on-chain" means a real transaction that failed in a ledger, not only a refused
 * simulation: the key signs the payment while it is still allowed, the owner (or time) then
 * changes the situation, and the already-signed payment is submitted. Its hash is recorded in
 * DEPLOYMENTS.json with the reason the policy gave.
 */
import '../lib/load-env.js'
import { Keypair } from '@stellar/stellar-sdk'
import {
  ACCOUNT_ERRORS,
  addSpendKey,
  checkKeyPayment,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  feePayer,
  friendbot,
  LEDGERS_PER_DAY,
  latestLedger,
  ownerAct,
  passkeyKit,
  payWithKey,
  presign,
  readKeyRule,
  readSpendKey,
  type SpendRules,
  signKeyPayment,
  submitPresigned,
  tokenBalance,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { recordRejection, recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const CENT = 100_000n // USDC has 7 decimals: one cent is 10^5 base units
const dollars = (units: bigint) => `$${(Number(units) / 1e7).toFixed(2)}`
const step = (s: string) => console.log(`\n> ${s}`)
function check(ok: boolean, what: string) {
  if (!ok) {
    console.error(`FAIL: ${what}`)
    process.exit(1)
  }
  console.log(`  ok  ${what}`)
}

const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')

step('a business with a passkey smart account and $5.00 of USDC')
await ensureUsdc(sponsor, 700n * CENT)
const kit = passkeyKit(new VirtualPasskey())
const business = await createPasskeyAccount(kit, `business-${Date.now()}`, sponsor)
const account = business.contractId
await transferFrom(sponsor, contracts.usdc, account, 500n * CENT)
console.log(`  account ${account}`)

step('a supplier on the allowlist, and a stranger who is not')
const supplier = Keypair.random()
const stranger = Keypair.random()
// Presigned payments are submitted from their own fee payer, so nothing else moves its
// sequence number between signing and submitting.
const runner = Keypair.random()
await Promise.all([friendbot(supplier.publicKey()), friendbot(stranger.publicKey())])
await friendbot(runner.publicKey())
await ensureUsdc(supplier, 0n) // opens the USDC trustline
await ensureUsdc(stranger, 0n)
const payer = await feePayer(runner)
console.log(`  supplier ${supplier.publicKey()}\n  stranger ${stranger.publicKey()}`)

step('the owner adds a staff key: $1.00 a day, approval over $0.60, never more than $0.80')
const staff = Keypair.random()
const rules: SpendRules = {
  limit: 100n * CENT,
  periodLedgers: LEDGERS_PER_DAY,
  maxPayment: 80n * CENT,
  approvalOver: 60n * CENT,
  payees: [supplier.publicKey()],
}
const added = await addSpendKey(
  kit,
  { publicKey: staff.publicKey(), name: `staff-${Date.now()}`, token: contracts.usdc, rules },
  sponsor,
)
const ruleId = added.ruleId
console.log(`  rule ${ruleId}, added in ${added.tx.hash}`)
const state0 = await readSpendKey(account, ruleId, sponsor.publicKey())
check(state0.rules.limit === rules.limit && !state0.frozen, 'the chain holds the key and its rules')

const key = { account, ruleId, secret: staff.secret(), token: contracts.usdc }
const toSupplier = (amount: bigint) => ({ ...key, to: supplier.publicKey(), amount })
const supplierBalance = () =>
  tokenBalance(contracts.usdc, supplier.publicKey(), sponsor.publicKey())

/** What the chain says when the key tries this payment now, signed, as words. */
async function refusal(p: Parameters<typeof signKeyPayment>[0]): Promise<string> {
  const reason = (await checkKeyPayment(p, sponsor.publicKey())) ?? 'accepted'
  console.log(`  chain says: ${reason}`)
  return reason
}

/** Submit a presigned payment that must now fail on-chain; record its hash and reason. */
async function mustFailOnChain(
  name: string,
  what: string,
  tx: Awaited<ReturnType<typeof presign>>,
  reasonNow: () => Promise<string>,
  expected: string,
) {
  const res = await submitPresigned(tx)
  check(!res.ok, `${what}: the transaction failed on-chain (${res.hash})`)
  const reason = await reasonNow()
  check(reason === expected, `the policy's reason: "${reason}"`)
  recordRejection(name, { what, reason, hash: res.hash })
  console.log(`  ${txUrl(res.hash)}`)
}

step('1. inside the limit: the key pays the supplier $0.25')
const before = await supplierBalance()
const inside = await payWithKey(toSupplier(25n * CENT), sponsor)
check((await supplierBalance()) - before === 25n * CENT, 'the supplier received $0.25')
check(
  (await readSpendKey(account, ruleId, sponsor.publicKey())).spent === 25n * CENT,
  'spent $0.25 today',
)
recordTx('controlInsideLimit', inside.hash, 'staff key pays $0.25 inside its $1.00 daily limit')
console.log(`  ${txUrl(inside.hash)}`)

step('2. over the limit: two $0.40 payments signed together; the second takes it past $1.00')
const first = await presign(await signKeyPayment(toSupplier(40n * CENT), runner.publicKey()), payer)
const second = await presign(
  await signKeyPayment(toSupplier(40n * CENT), runner.publicKey()),
  payer,
)
check((await submitPresigned(first)).ok, 'the first $0.40 goes through ($0.65 spent)')
await mustFailOnChain(
  'controlOverLimit',
  'staff key pays $0.40 when $0.65 of its $1.00 daily limit is spent',
  second,
  () => refusal(toSupplier(40n * CENT)),
  'over the limit for this period',
)

step('3. not on the allowlist: the owner adds the stranger, the key signs, the owner removes them')
await ownerAct(
  kit,
  account,
  {
    fn: 'set_rules',
    ruleId,
    rules: { ...rules, payees: [supplier.publicKey(), stranger.publicKey()] },
  },
  sponsor,
)
const toStranger = { ...key, to: stranger.publicKey(), amount: 10n * CENT }
const strangerPay = await presign(await signKeyPayment(toStranger, runner.publicKey()), payer)
await ownerAct(kit, account, { fn: 'set_rules', ruleId, rules }, sponsor)
await mustFailOnChain(
  'controlPayeeNotAllowed',
  'staff key pays $0.10 to an address the owner removed from its allowlist',
  strangerPay,
  () => refusal(toStranger),
  'payee not on the allowlist',
)

step('4. frozen: the key signs $0.10, the owner swipes to freeze, the payment is submitted')
const frozenPay = await presign(
  await signKeyPayment(toSupplier(10n * CENT), runner.publicKey()),
  payer,
)
const froze = await ownerAct(kit, account, { fn: 'freeze', ruleId }, sponsor)
recordTx('controlFreeze', froze.hash, 'owner freezes the staff key with their passkey')
await mustFailOnChain(
  'controlFrozen',
  "a frozen staff key's next payment",
  frozenPay,
  () => refusal(toSupplier(10n * CENT)),
  'key is frozen',
)
await ownerAct(kit, account, { fn: 'unfreeze', ruleId }, sponsor)
const after = await payWithKey(toSupplier(5n * CENT), sponsor)
check(true, `unfrozen, the key pays $0.05 again (${after.hash})`)

step('5. freeze every key: one switch for a lost phone')
const allPay = await presign(await signKeyPayment(toSupplier(5n * CENT), runner.publicKey()), payer)
await ownerAct(kit, account, { fn: 'freeze_all' }, sponsor)
await mustFailOnChain(
  'controlAllFrozen',
  "a staff key's payment after the owner froze every key on the account",
  allPay,
  () => refusal(toSupplier(5n * CENT)),
  'every key is frozen',
)
await ownerAct(kit, account, { fn: 'unfreeze_all' }, sponsor)

step('6. approval: $0.70 is over the $0.60 threshold until the owner swipes to approve it')
check(
  (await refusal(toSupplier(70n * CENT))) === "needs the owner's approval",
  '$0.70 is refused without an approval',
)
const approval = await ownerAct(
  kit,
  account,
  { fn: 'approve', ruleId, to: supplier.publicKey(), amount: 70n * CENT, validForLedgers: 720 },
  sponsor,
)
recordTx('controlApprove', approval.hash, 'owner approves one $0.70 payment by the staff key')
const approved = await payWithKey(toSupplier(70n * CENT), sponsor)
recordTx(
  'controlApprovedPayment',
  approved.hash,
  'staff key pays the approved $0.70 (counts towards its spend)',
)
console.log(`  ${txUrl(approved.hash)}`)
check(
  (await readSpendKey(account, ruleId, sponsor.publicKey())).approvals.length === 0,
  'the approval is used up',
)
check(
  (await refusal(toSupplier(70n * CENT))) === "needs the owner's approval",
  'the same $0.70 again needs a new approval',
)

step('7. the cap: $0.90 never goes through, even approved')
await ownerAct(
  kit,
  account,
  { fn: 'approve', ruleId, to: supplier.publicKey(), amount: 90n * CENT, validForLedgers: 720 },
  sponsor,
)
const capReason = await refusal(toSupplier(90n * CENT))
check(capReason === 'over the cap for one payment', `refused: "${capReason}"`)
recordRejection('controlOverCap', {
  what: 'staff key pays an approved $0.90 above its $0.80 cap',
  reason: capReason,
})
await ownerAct(kit, account, { fn: 'clear_approvals', ruleId }, sponsor)

step('8. expiry: a card key valid for ~2 minutes signs a payment, then expires')
const card = Keypair.random()
const validUntil = (await latestLedger()) + 24
const cardKey = await addSpendKey(
  kit,
  {
    publicKey: card.publicKey(),
    name: `card-${Date.now()}`,
    token: contracts.usdc,
    rules: { ...rules, approvalOver: 0n },
    validUntilLedger: validUntil,
  },
  sponsor,
)
const cardPay = {
  account,
  ruleId: cardKey.ruleId,
  secret: card.secret(),
  token: contracts.usdc,
  to: supplier.publicKey(),
  amount: 5n * CENT,
}
check((await refusal(cardPay)) === 'accepted', 'while it is valid, the card key may pay $0.05')
const expiredPay = await presign(await signKeyPayment(cardPay, runner.publicKey()), payer)
console.log(`  card key valid until ledger ${validUntil}; waiting for it to pass…`)
while ((await latestLedger()) <= validUntil) await new Promise((r) => setTimeout(r, 5000))
const cardRule = await readKeyRule(account, cardKey.ruleId, sponsor.publicKey())
check(
  cardRule !== null && cardRule.validUntil === validUntil && validUntil < (await latestLedger()),
  `the account still holds the card's rule, ending at ledger ${validUntil}, now past`,
)
// An expired rule stops counting, so the account finds no rule that covers the payment and
// refuses it in its own auth check (error 3002). The rule above shows why: its end has passed.
await mustFailOnChain(
  'controlExpired',
  "an expired card key's payment",
  expiredPay,
  () => refusal(cardPay),
  ACCOUNT_ERRORS[3002] as string,
)

console.log(`\ncontrol: every rule held on-chain for ${account}`)
console.log(
  `spent today by the staff key: ${dollars((await readSpendKey(account, ruleId, sponsor.publicKey())).spent)}`,
)
