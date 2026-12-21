import {
  type Account,
  Address,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  StrKey,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import {
  createCallContractContext,
  createEd25519Signer,
  type SmartAccountKit,
} from 'smart-account-kit'
import { signForAccount } from './kit.js'
import { contracts, network, smartAccounts } from './network.js'
import { signWithScopedKey } from './scoped-keys.js'
import { ChainRejected, type Submitted, server, simulate, submitSponsored } from './submit.js'

/**
 * Spend keys: staff, agent and card keys on a business's smart account. Each is an Ed25519 key,
 * the only signer of a context rule that covers one token contract (USDC, say), with Swipe's
 * spend policy attached. The account runs the policy on every payment the key signs, so the
 * limit, allowlist, freeze and approval threshold hold on-chain even if the key leaks.
 */

/** A key's rules, as the spend policy stores them. Amounts are token base units. */
export interface SpendRules {
  /** Most the key may spend per period. */
  limit: bigint
  /** Period length in ledgers (~5s each). */
  periodLedgers: number
  /** No single payment above this, approved or not. 0n for no cap. */
  maxPayment: bigint
  /** One payment above this needs the owner's approval. 0n for none. */
  approvalOver: bigint
  /** Who the key may pay (G... or C... addresses). Empty means anyone. */
  payees: string[]
}

/** A payment the owner approved in advance: this payee, this amount, once, until a ledger. */
export interface Approval {
  to: string
  amount: bigint
  until: number
}

export interface SpendKeyState {
  rules: SpendRules
  frozen: boolean
  windowStart: number
  spent: bigint
  approvals: Approval[]
}

/** About a day in ledgers. */
export const LEDGERS_PER_DAY = 17_280

/** Error numbers from contracts/spend-policy (stable), as words for people. */
export const SPEND_ERRORS: Record<number, string> = {
  1: 'not a Swipe key',
  2: 'already set up',
  3: 'rules not valid',
  4: 'key is frozen',
  5: 'over the limit for this period',
  6: 'payee not on the allowlist',
  7: "needs the owner's approval",
  8: 'not a payment',
  9: 'no signer',
  10: 'over the cap for one payment',
  11: 'every key is frozen',
  12: 'approval not valid',
  13: 'too many approvals waiting',
}

/** The OpenZeppelin account's error for a rule past its `valid_until`. */
const PAST_VALID_UNTIL = 3005

/** Turn a chain error message into the reason a key was refused, if we know it. */
export function spendError(message: string): string | undefined {
  const n = Number(/Error\(Contract, #(\d+)\)/.exec(message)?.[1])
  if (n === PAST_VALID_UNTIL) return 'key has expired'
  return SPEND_ERRORS[n]
}

/**
 * When the spend policy refuses inside the account's auth check, the chain reports only
 * "Error(Auth, InvalidAction)"; the policy's own error is in the diagnostic events. Find the
 * first error event the spend policy (or the account, for expiry) emitted and name it.
 */
export function refusalFromEvents(
  events: unknown[] | undefined,
  account?: string,
): string | undefined {
  const ids = (id: string) => [id, Buffer.from(StrKey.decodeContract(id)).toString('hex')]
  const policy = ids(contracts.spendPolicy)
  const owner = account ? ids(account) : []
  for (const ev of events ?? []) {
    const json = JSON.stringify(ev, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    if (!json.includes('{"symbol":"error"}')) continue
    const code = Number(/"error":\{"contract":(\d+)\}/.exec(json)?.[1])
    if (!code) continue
    if (policy.some((p) => json.includes(p)) && SPEND_ERRORS[code]) return SPEND_ERRORS[code]
    if (owner.some((p) => json.includes(p)) && code === PAST_VALID_UNTIL) return 'key has expired'
  }
  return undefined
}

const addr = (a: string) => new Address(a).toScVal()
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' })

/** The `KeyRules` struct as the contract decodes it: a map with its fields in name order. */
export function rulesScVal(r: SpendRules): xdr.ScVal {
  const field = (name: string, val: xdr.ScVal) =>
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val })
  return xdr.ScVal.scvMap([
    field('approval_over', i128(r.approvalOver)),
    field('limit', i128(r.limit)),
    field('max_payment', i128(r.maxPayment)),
    field('payees', xdr.ScVal.scvVec(r.payees.map(addr))),
    field('period_ledgers', u32(r.periodLedgers)),
  ])
}

/**
 * The owner (passkey) adds a spend key: a rule on `token` whose only signer is `publicKey`,
 * limited by the spend policy. `validUntilLedger` makes it expire. One passkey approval.
 */
export async function addSpendKey(
  kit: SmartAccountKit,
  key: {
    publicKey: string
    name: string
    token: string
    rules: SpendRules
    validUntilLedger?: number
  },
  sponsor: Keypair,
): Promise<{ ruleId: number; tx: Submitted }> {
  const signer = createEd25519Signer(
    smartAccounts.ed25519Verifier,
    Keypair.fromPublicKey(key.publicKey).rawPublicKey(),
  )
  const policies = new Map<string, unknown>([[contracts.spendPolicy, rulesScVal(key.rules)]])
  const assembled = await kit.rules.add(
    createCallContractContext(key.token),
    key.name,
    [signer],
    policies,
    key.validUntilLedger,
  )
  const signed = await kit.signAdmin(assembled)
  const op = signed.built?.operations[0] as Operation.InvokeHostFunction | undefined
  if (!op) throw new Error('rule transaction has no operation')
  const tx = await submitSponsored(op.func, op.auth ?? [], sponsor)
  const rules = await kit.rules.list()
  const rule = rules.filter((r) => r.name === key.name).sort((a, b) => b.id - a.id)[0]
  if (!rule) throw new Error(`rule "${key.name}" not found after adding it`)
  return { ruleId: rule.id, tx }
}

/** A payment the key signed, not yet submitted: `func` plus the signed authorizations. */
export interface SignedPayment {
  func: xdr.HostFunction
  auth: xdr.SorobanAuthorizationEntry[]
}

/**
 * The key signs a token transfer out of the business account. Throws ChainRejected (with the
 * policy's reason in `spendError`) if the chain would refuse it right now.
 */
export async function signKeyPayment(
  p: { account: string; ruleId: number; secret: string; token: string; to: string; amount: bigint },
  feeSource: string,
): Promise<SignedPayment> {
  try {
    return await signWithScopedKey(
      p.account,
      p.ruleId,
      p.secret,
      p.token,
      'transfer',
      [addr(p.account), addr(p.to), i128(p.amount)],
      feeSource,
    )
  } catch (err) {
    throw explain(err)
  }
}

/**
 * Would the chain accept this key payment right now? Signs it and simulates with the signature
 * in place, which runs the account's auth check and the spend policy (an unsigned simulation
 * skips both). Returns null if it would be accepted, or the reason it would be refused.
 */
export async function checkKeyPayment(
  p: Parameters<typeof signKeyPayment>[0],
  feeSource: string,
): Promise<string | null> {
  let signed: SignedPayment
  try {
    signed = await signKeyPayment(p, feeSource)
  } catch (err) {
    if (err instanceof ChainRejected) return spendError(err.message) ?? err.message
    throw err
  }
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func: signed.func, auth: signed.auth }))
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (!rpc.Api.isSimulationError(sim)) return null
  return refusalFromEvents(sim.events, p.account) ?? spendError(sim.error) ?? sim.error
}

/** Sign and submit a key's payment with the fee sponsored. */
export async function payWithKey(
  p: Parameters<typeof signKeyPayment>[0],
  sponsor: Keypair,
): Promise<Submitted> {
  const { func, auth } = await signKeyPayment(p, sponsor.publicKey())
  try {
    return await submitSponsored(func, auth, sponsor)
  } catch (err) {
    throw explain(err)
  }
}

/** Wrap a chain refusal so its message starts with the policy's reason, when there is one. */
function explain(err: unknown): unknown {
  if (!(err instanceof ChainRejected)) return err
  const reason = spendError(err.message)
  return reason ? new ChainRejected(`${reason} (${err.message})`, err.hash) : err
}

/**
 * A fee payer for presigned transactions: its keypair and one account object whose sequence
 * number goes up with each transaction built, so several can be signed before any is sent.
 * They must then be submitted in the order they were built.
 */
export interface FeePayer {
  keypair: Keypair
  account: Account
}

export async function feePayer(keypair: Keypair): Promise<FeePayer> {
  return { keypair, account: await server().getAccount(keypair.publicKey()) }
}

/**
 * Build and sign a transaction for a signed payment now, to submit later. `payer` is the
 * transaction source and fee payer. Used to show that the chain itself refuses a payment
 * that was valid when signed: freeze the key (or let it expire) in between, then submit.
 */
export async function presign(
  payment: SignedPayment,
  payer: FeePayer,
  timeoutSeconds = 600,
): Promise<Transaction> {
  // Building increments `payer.account`'s sequence number, so the next presign follows on.
  const tx = new TransactionBuilder(payer.account, {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func: payment.func, auth: payment.auth }))
    .setTimeout(timeoutSeconds)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw explain(new ChainRejected(sim.error))
  const prepared = rpc.assembleTransaction(tx, sim).build()
  prepared.sign(payer.keypair)
  return prepared
}

/** Submit a presigned transaction and report whether it succeeded or failed on-chain. */
export async function submitPresigned(
  tx: Transaction,
): Promise<{ hash: string; ok: boolean; ledger?: number }> {
  const s = server()
  const sent = await s.sendTransaction(tx)
  if (sent.status === 'ERROR')
    throw new Error(`not accepted for inclusion: ${sent.errorResult?.toXdr('base64')}`)
  const res = await s.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 })
  if (res.status === 'SUCCESS') return { hash: sent.hash, ok: true, ledger: res.ledger }
  if (res.status === 'FAILED') return { hash: sent.hash, ok: false, ledger: res.ledger }
  throw new Error(`transaction ${sent.hash} not found after 30s`)
}

/** What the owner can do to keys, as calls to the spend policy. */
export type OwnerAction =
  | { fn: 'freeze' | 'unfreeze' | 'clear_approvals'; ruleId: number }
  | { fn: 'freeze_all' | 'unfreeze_all' }
  | { fn: 'set_rules'; ruleId: number; rules: SpendRules }
  | { fn: 'approve'; ruleId: number; to: string; amount: bigint; validForLedgers: number }

function ownerArgs(account: string, a: OwnerAction): xdr.ScVal[] {
  const args = [addr(account)]
  if (!('ruleId' in a)) return args // freeze_all / unfreeze_all act on the whole account
  args.push(u32(a.ruleId))
  if (a.fn === 'set_rules') args.push(rulesScVal(a.rules))
  if (a.fn === 'approve') args.push(addr(a.to), i128(a.amount), u32(a.validForLedgers))
  return args
}

/**
 * Build an owner action as a call the account authorizes: returns the call and its unsigned
 * auth entries. The owner signs them (passkey, default rule) and a sponsor submits. Split from
 * `ownerAct` so a browser can sign with its own passkey.
 */
export async function prepareOwnerAction(
  account: string,
  action: OwnerAction,
  feeSource: string,
): Promise<{
  func: xdr.HostFunction
  auth: xdr.SorobanAuthorizationEntry[]
  latestLedger: number
}> {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.spendPolicy,
        function: action.fn,
        args: ownerArgs(account, action),
      }),
    )
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw explain(new ChainRejected(sim.error))
  const op = tx.operations[0] as Operation.InvokeHostFunction
  return { func: op.func, auth: sim.result?.auth ?? [], latestLedger: sim.latestLedger }
}

/** The owner acts on keys (freeze, approve, change rules), signing with the passkey. */
export async function ownerAct(
  kit: SmartAccountKit,
  account: string,
  action: OwnerAction,
  sponsor: Keypair,
): Promise<Submitted> {
  const call = await prepareOwnerAction(account, action, sponsor.publicKey())
  const signed = await signForAccount(kit, account, call.auth, call.latestLedger + 60)
  try {
    return await submitSponsored(call.func, signed, sponsor)
  } catch (err) {
    throw explain(err)
  }
}

/** Read a key's rules, frozen flag and spend in the current period from the chain. */
export async function readSpendKey(
  account: string,
  ruleId: number,
  feeSource: string,
): Promise<SpendKeyState> {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.spendPolicy,
        function: 'get',
        args: [addr(account), u32(ruleId)],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw explain(new ChainRejected(sim.error))
  const raw = sim.result ? scValToNative(sim.result.retval) : null
  if (!raw) throw new Error('spend policy returned nothing')
  const r = raw.rules
  return {
    rules: {
      limit: BigInt(r.limit),
      periodLedgers: Number(r.period_ledgers),
      maxPayment: BigInt(r.max_payment),
      approvalOver: BigInt(r.approval_over),
      payees: r.payees as string[],
    },
    frozen: Boolean(raw.frozen),
    windowStart: Number(raw.window_start),
    spent: BigInt(raw.spent),
    approvals: (raw.approvals as { to: string; amount: bigint; until: number }[]).map((a) => ({
      to: a.to,
      amount: BigInt(a.amount),
      until: Number(a.until),
    })),
  }
}

/** The latest closed ledger, for expiry ledgers ("valid until now + N"). */
export async function latestLedger(): Promise<number> {
  return (await server().getLatestLedger()).sequence
}

/** A key's rule on the account, as the account itself reports it. */
export interface KeyRule {
  /** Ed25519 public keys (G...) of the rule's signers that go through Swipe's verifier. */
  keys: string[]
  /** The one contract the rule covers, if it covers exactly one. */
  contract: string | null
  /** Whether Swipe's spend policy is attached. */
  hasSpendPolicy: boolean
  /** Last ledger the rule is valid on, or null if it doesn't expire. */
  validUntil: number | null
}

/** Read rule `ruleId` from the account (`get_context_rule`). Null if there's no such rule. */
export async function readKeyRule(
  account: string,
  ruleId: number,
  feeSource: string,
): Promise<KeyRule | null> {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: account,
        function: 'get_context_rule',
        args: [u32(ruleId)],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim) || !sim.result) return null
  const rule = scValToNative(sim.result.retval) as {
    context_type: [string, string?]
    signers: [string, string, Buffer?][]
    policies: string[]
    valid_until?: number | null
  }
  const keys = rule.signers
    .filter((s) => s[0] === 'External' && s[1] === smartAccounts.ed25519Verifier && s[2])
    .map((s) => StrKey.encodeEd25519PublicKey(s[2] as Buffer))
  return {
    keys,
    contract: rule.context_type[0] === 'CallContract' ? (rule.context_type[1] ?? null) : null,
    hasSpendPolicy: rule.policies.includes(contracts.spendPolicy),
    validUntil: rule.valid_until ?? null,
  }
}

/** Whether the owner has frozen every key on the account. */
export async function isAllFrozen(account: string, feeSource: string): Promise<boolean> {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.spendPolicy,
        function: 'is_all_frozen',
        args: [addr(account)],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  return sim.result ? scValToNative(sim.result.retval) === true : false
}
