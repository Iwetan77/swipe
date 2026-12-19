import { Address, type xdr } from '@stellar/stellar-sdk'
import { ApiError } from './errors.js'

/*
 * The relay: Swipe pays the network fee for a short list of calls a browser's passkey account
 * needs before it can pay or take payments. Anything else is refused before it reaches the
 * chain, so the sponsor's fee budget can't be spent on arbitrary transactions.
 */

/** Admin calls an account may make on itself through the relay (OZ stellar-accounts names). */
export const ADMIN_FUNCTIONS = new Set(['add_context_rule'])

export type RelayCall =
  { kind: 'deploy_account' } | { kind: 'account_admin'; account: string; fn: string }

const refuse = (why: string) =>
  new ApiError(400, 'not_relayable', `Swipe does not sponsor this call (${why}).`)

/**
 * What a relay request is, or why it's refused. The caller must still confirm an
 * `account_admin` target runs the smart-account wasm (that needs the chain).
 */
export function classifyRelay(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  accountWasmHash: string,
): RelayCall {
  if (func.type === 'hostFunctionTypeCreateContractV2') {
    const exec = func.createContractV2.executable
    if (exec.type !== 'contractExecutableWasm') throw refuse('not a wasm contract')
    if (exec.wasmHash.toXdr('hex') !== accountWasmHash) throw refuse('not a Swipe account')
    return { kind: 'deploy_account' }
  }
  if (func.type === 'hostFunctionTypeInvokeContract') {
    const call = func.invokeContract
    const account = Address.fromScAddress(call.contractAddress).toString()
    const fn = String(call.functionName)
    if (!ADMIN_FUNCTIONS.has(fn)) throw refuse(`function ${fn}`)
    // An account changing its own rules authorizes the call itself, and nobody else signs.
    const signers = auth.map(authAddress)
    if (!signers.length || signers.some((a) => a !== account))
      throw refuse('only the account itself may authorize its admin calls')
    return { kind: 'account_admin', account, fn }
  }
  throw refuse('unsupported call')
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
    const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs)
    if (recent.length >= max)
      throw new ApiError(429, 'rate_limited', 'Too many requests. Try again in a little while.')
    recent.push(t)
    hits.set(key, recent)
  }
}
