import { Address, type xdr } from '@stellar/stellar-sdk'
import { ApiError } from './errors.js'

/*
 * The relay: Swipe pays the network fee for a short list of calls a browser's passkey account
 * needs before it can pay or take payments. Anything else is refused before it reaches the
 * chain, so the sponsor's fee budget can't be spent on arbitrary transactions.
 */

/** Admin calls an account may make on itself (OZ stellar-accounts names). */
export const ADMIN_FUNCTIONS = new Set(['add_context_rule', 'remove_context_rule'])

/** What the owner may do to the account's keys on Swipe's spend policy. */
export const OWNER_FUNCTIONS = new Set([
  'freeze',
  'unfreeze',
  'freeze_all',
  'unfreeze_all',
  'approve',
  'clear_approvals',
  'set_rules',
])

/** The contracts the relay knows: Swipe's account wasm, the spend policy, the dollar tokens. */
export interface RelayTargets {
  accountWasmHash: string
  spendPolicy: string
  /** Token contracts (USDC, EURC) a key may pay in. */
  tokens: string[]
  /** Swipe's payout-batch contract, or null where it isn't deployed. */
  payoutBatch: string | null
}

export type RelayCall =
  | { kind: 'deploy_account' }
  | { kind: 'account_admin'; account: string; fn: string }
  | { kind: 'key_owner'; account: string; fn: string }
  | { kind: 'key_payment'; account: string; token: string }
  | { kind: 'payout'; account: string }

const refuse = (why: string) =>
  new ApiError(400, 'not_relayable', `Swipe does not sponsor this call (${why}).`)

/**
 * What a relay request is, or why it's refused. Every kind but `deploy_account` names the
 * Swipe account it acts for; the caller must still confirm that account runs the smart-account
 * wasm (that needs the chain).
 */
export function classifyRelay(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  targets: RelayTargets,
): RelayCall {
  if (func.type === 'hostFunctionTypeCreateContractV2') {
    const exec = func.createContractV2.executable
    if (exec.type !== 'contractExecutableWasm') throw refuse('not a wasm contract')
    if (exec.wasmHash.toXdr('hex') !== targets.accountWasmHash) throw refuse('not a Swipe account')
    return { kind: 'deploy_account' }
  }
  if (func.type !== 'hostFunctionTypeInvokeContract') throw refuse('unsupported call')

  const call = func.invokeContract
  const contract = Address.fromScAddress(call.contractAddress).toString()
  const fn = String(call.functionName)
  const firstArg = () => {
    const a = call.args[0]
    if (a?.type !== 'scvAddress') throw refuse('first argument is not an address')
    return Address.fromScVal(a).toString()
  }
  // Every kind below is authorized by one account alone: nobody else's signature rides along.
  const onlyBy = (account: string) => {
    const signers = auth.map(authAddress)
    if (!signers.length || signers.some((a) => a !== account))
      throw refuse('only the account itself may authorize this call')
  }

  // The owner acting on the account's keys: freeze, approve, change rules.
  if (contract === targets.spendPolicy) {
    if (!OWNER_FUNCTIONS.has(fn)) throw refuse(`function ${fn}`)
    const account = firstArg()
    onlyBy(account)
    return { kind: 'key_owner', account, fn }
  }

  // The owner paying many people at once from the account.
  if (targets.payoutBatch && contract === targets.payoutBatch) {
    if (fn !== 'pay') throw refuse(`function ${fn}`)
    const account = firstArg()
    onlyBy(account)
    return { kind: 'payout', account }
  }

  // A key paying out of the account. The account's own rules (and the spend policy) decide
  // whether the key may; the relay only pays the fee.
  if (targets.tokens.includes(contract)) {
    if (fn !== 'transfer' || call.args.length !== 3) throw refuse(`function ${fn}`)
    const account = firstArg()
    onlyBy(account)
    return { kind: 'key_payment', account, token: contract }
  }

  // The account changing its own rules.
  if (!ADMIN_FUNCTIONS.has(fn)) throw refuse(`function ${fn}`)
  onlyBy(contract)
  return { kind: 'account_admin', account: contract, fn }
}

function authAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = entry.credentials
  const sc =
    c.type === 'sorobanCredentialsAddress'
      ? c.address.address
      : c.type === 'sorobanCredentialsAddressV2'
        ? c.addressV2.address
        : null
  return sc ? Address.fromScAddress(sc).toString() : null
}

/** A sliding-window limit per key (an IP, an account). In memory: one API process. */
export function rateLimit(max: number, windowMs: number, now: () => number) {
  const hits = new Map<string, number[]>()
  return (key: string) => {
    const t = now()
    // Forget callers who have gone quiet, so a long-running server doesn't collect them.
    if (hits.size > 5000)
      for (const [k, times] of hits) if (t - (times.at(-1) ?? 0) >= windowMs) hits.delete(k)
    const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs)
    if (recent.length >= max)
      throw new ApiError(429, 'rate_limited', 'Too many requests. Try again in a little while.')
    recent.push(t)
    hits.set(key, recent)
  }
}
