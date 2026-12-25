import { Address, nativeToScVal, StrKey, type xdr } from '@stellar/stellar-sdk'
import { parsePayTo } from './muxed.js'
import { contracts } from './network.js'

/** One person sending dollars (or euros) out of their account. `to` may carry an id (an M... or W... address). */
export interface SendTerms {
  from: string
  to: string
  amount: bigint
  /** The token's contract. USDC when left out. */
  token?: string
}

/** The account an address pays: itself, or the one inside an M... or W... address. */
export function accountOf(address: string): string | null {
  if (StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address)) return address
  try {
    return parsePayTo(address).account
  } catch {
    return null
  }
}

export const sendArgs = (t: SendTerms): xdr.ScVal[] => [
  new Address(t.from).toScVal(),
  new Address(t.to).toScVal(),
  nativeToScVal(t.amount, { type: 'i128' }),
]

const sameArgs = (a: readonly xdr.ScVal[], b: xdr.ScVal[]) =>
  a.length === b.length && a.every((v, i) => v.toXdr('base64') === b[i]?.toXdr('base64'))

/**
 * Whether a prepared call is exactly this send and nothing more. The person's own browser asks
 * before they sign: a passkey prompt doesn't show what it approves, so the page has to know.
 */
export function isSend(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  terms: SendTerms,
): boolean {
  const args = sendArgs(terms)
  const isTransfer = (call: xdr.InvokeContractArgs) =>
    Address.fromScAddress(call.contractAddress).toString() === (terms.token ?? contracts.usdc) &&
    String(call.functionName) === 'transfer' &&
    sameArgs(call.args, args)
  if (func.type !== 'hostFunctionTypeInvokeContract' || !isTransfer(func.invokeContract))
    return false
  return (
    auth.length === 1 &&
    auth.every((e) => {
      const root = e.rootInvocation
      return (
        root.subInvocations.length === 0 &&
        root.function.type === 'sorobanAuthorizedFunctionTypeContractFn' &&
        isTransfer(root.function.contractFn)
      )
    })
  )
}
