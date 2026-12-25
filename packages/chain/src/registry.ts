import {
  Address,
  type Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk'
import { contracts, network } from './network.js'
import { invokeWithScopedKey } from './scoped-keys.js'
import { type SendTerms, sendArgs } from './send.js'
import { ChainRejected, invokeAs, server, simulate } from './submit.js'

/** Error numbers from contracts/invoice-registry (stable). */
export const REGISTRY_ERRORS: Record<number, string> = {
  1: 'AlreadyExists',
  2: 'NotFound',
  3: 'NotOpen',
  4: 'WrongToken',
  5: 'WrongAmount',
  6: 'Expired',
  7: 'InvalidAmount',
}

/** Turn "Error(Contract, #5)" in a simulation error into "WrongAmount". */
export function registryError(message: string): string | undefined {
  const n = /Error\(Contract, #(\d+)\)/.exec(message)?.[1]
  return n ? REGISTRY_ERRORS[Number(n)] : undefined
}

/** What a successful simulation returned. */
function returned(sim: rpc.Api.SimulateTransactionSuccessResponse): xdr.ScVal {
  if (!sim.result) throw new Error('the simulation returned nothing')
  return sim.result.retval
}

const addr = (a: string) => new Address(a).toScVal()
const u64 = (n: bigint) => nativeToScVal(n, { type: 'u64' })
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })

export interface InvoiceTerms {
  merchant: string
  id: bigint
  token: string
  amount: bigint
}

/** The business records an invoice, signing with a classic key (its own account). */
export function createInvoice(
  merchant: Keypair,
  t: Omit<InvoiceTerms, 'merchant'>,
  expiresAt = 0n,
) {
  return invokeAs(merchant, contracts.invoiceRegistry, 'create', [
    addr(merchant.publicKey()),
    u64(t.id),
    addr(t.token),
    i128(t.amount),
    u64(expiresAt),
  ])
}

/**
 * Build `pay(payer, merchant, id, token, amount)` and simulate it to learn which authorizations
 * it needs. Returns the call and the unsigned auth entries; the payer signs those (with a
 * passkey, say) and a sponsor submits. `feeSource` only fills the simulated envelope.
 */
export async function preparePay(
  payer: string,
  t: InvoiceTerms,
  feeSource: string,
): Promise<{
  func: xdr.HostFunction
  auth: xdr.SorobanAuthorizationEntry[]
  latestLedger: number
}> {
  const s = server()
  const source = await s.getAccount(feeSource)
  const tx = new TransactionBuilder(source, {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.invoiceRegistry,
        function: 'pay',
        args: [addr(payer), addr(t.merchant), u64(t.id), addr(t.token), i128(t.amount)],
      }),
    )
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) {
    const name = registryError(sim.error)
    throw new ChainRejected(name ? `invoice registry refused: ${name}` : sim.error)
  }
  const op = tx.operations[0] as Operation.InvokeHostFunction
  return { func: op.func, auth: sim.result?.auth ?? [], latestLedger: sim.latestLedger }
}

export interface OnChainInvoice {
  token: string
  amount: bigint
  expiresAt: bigint
  status: 'Open' | 'Paid' | 'Cancelled'
  payer: string | null
}

/** Read an invoice from the registry (a free simulation; nothing is submitted). */
export async function readInvoice(
  merchant: string,
  id: bigint,
  feeSource: string,
): Promise<OnChainInvoice> {
  const s = server()
  const tx = new TransactionBuilder(await s.getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.invoiceRegistry,
        function: 'get',
        args: [addr(merchant), u64(id)],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(registryError(sim.error) ?? sim.error)
  const v = scValToNative(returned(sim)) as {
    token: string
    amount: bigint
    expires_at: bigint
    status: [string]
    payer?: string
  }
  return {
    token: v.token,
    amount: v.amount,
    expiresAt: v.expires_at,
    status: v.status[0] as OnChainInvoice['status'],
    payer: v.payer ?? null,
  }
}

/** A token balance read straight from its contract (works for G and C addresses). */
export async function tokenBalance(
  token: string,
  holder: string,
  feeSource: string,
): Promise<bigint> {
  const s = server()
  const tx = new TransactionBuilder(await s.getAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: token,
        function: 'balance',
        args: [addr(holder)],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error)
  return BigInt(scValToNative(returned(sim)) as bigint)
}

/**
 * Build a send for the owner to sign: a plain USDC transfer out of their account. The simulation
 * refuses what the token would refuse (not enough money, no USDC line on the other side).
 */
export async function prepareSend(t: SendTerms, feeSource: string) {
  const tx = new TransactionBuilder(await server().getAccount(feeSource), {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: t.token ?? contracts.usdc,
        function: 'transfer',
        args: sendArgs(t),
      }),
    )
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  const op = tx.operations[0] as Operation.InvokeHostFunction
  return { func: op.func, auth: sim.result?.auth ?? [], latestLedger: sim.latestLedger }
}

/** Move a token from a classic account (which signs and pays its own fee). */
export function transferFrom(from: Keypair, token: string, to: string, amount: bigint) {
  return invokeAs(from, token, 'transfer', [addr(from.publicKey()), addr(to), i128(amount)])
}

/** A business (smart account) creates an invoice through its scoped invoicing key. */
export function createInvoiceScoped(
  business: { account: string; ruleId: number; secret: string },
  t: Omit<InvoiceTerms, 'merchant'>,
  expiresAt: bigint,
  sponsor: Keypair,
) {
  return invokeWithScopedKey(
    business.account,
    business.ruleId,
    business.secret,
    contracts.invoiceRegistry,
    'create',
    [addr(business.account), u64(t.id), addr(t.token), i128(t.amount), u64(expiresAt)],
    sponsor,
  )
}

/** A business cancels an open invoice through its scoped invoicing key. */
export function cancelInvoiceScoped(
  business: { account: string; ruleId: number; secret: string },
  id: bigint,
  sponsor: Keypair,
) {
  return invokeWithScopedKey(
    business.account,
    business.ruleId,
    business.secret,
    contracts.invoiceRegistry,
    'cancel',
    [addr(business.account), u64(id)],
    sponsor,
  )
}

export type Settled =
  /** The invoice is paid by this payer: by this call, or by an earlier one whose answer was lost. */
  | { paid: true; hash: string | null }
  /** The registry will never take this payment: the invoice was paid, cancelled or has expired. */
  | { paid: false; reason: string }

/**
 * Pay an invoice from a classic account, safe to repeat. The registry takes one payment per
 * invoice, so when a call fails the invoice itself says what is true: paid by us (an earlier try
 * landed), closed to us for good, or still open, in which case the error is thrown and the caller
 * may try again.
 */
export async function settleInvoice(payer: Keypair, t: InvoiceTerms): Promise<Settled> {
  const from = payer.publicKey()
  try {
    const args = [addr(from), addr(t.merchant), u64(t.id), addr(t.token), i128(t.amount)]
    const sent = await invokeAs(payer, contracts.invoiceRegistry, 'pay', args)
    return { paid: true, hash: sent.hash }
  } catch (err) {
    const inv = await readInvoice(t.merchant, t.id, from)
    if (inv.status === 'Paid')
      return inv.payer === from
        ? { paid: true, hash: null }
        : { paid: false, reason: 'already paid another way' }
    if (inv.status === 'Cancelled') return { paid: false, reason: 'cancelled' }
    if (inv.expiresAt !== 0n && BigInt(Math.floor(Date.now() / 1000)) > inv.expiresAt)
      return { paid: false, reason: 'closed before the money arrived' }
    throw err
  }
}
