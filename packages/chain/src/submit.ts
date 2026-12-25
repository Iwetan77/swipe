import { ChannelsClient } from '@openzeppelin/relayer-plugin-channels'
import {
  Account,
  Address,
  FeeBumpTransaction,
  type Keypair,
  Operation,
  rpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { entryAddress } from './kit.js'
import { network } from './network.js'
import { server } from './rpc.js'
import { accountOf } from './send.js'
import { inTurn, leastBusy, signFor } from './turns.js'

export { server }

/**
 * A source for simulations when the caller has no funded account (an agent with only a key).
 * The chain simulates against it without it existing; it can never submit.
 */
export const NULL_ACCOUNT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

/** The account to build a transaction from: the fee source, or the null account to simulate. */
export async function sourceAccount(feeSource: string): Promise<Account> {
  return feeSource === NULL_ACCOUNT
    ? new Account(NULL_ACCOUNT, '0')
    : server().getAccount(feeSource)
}

/** Ask the chain what a transaction would do, without sending it. */
export const simulate = (
  tx: Parameters<rpc.Server['simulateTransaction']>[0],
): Promise<rpc.Api.SimulateTransactionResponse> => server().simulateTransaction(tx)

/** Where a sponsored transaction went: OpenZeppelin Channels, or Swipe's own sponsor account. */
export type SponsorRoute = 'channels' | 'sponsor'

export interface Submitted {
  hash: string
  route: SponsorRoute
  ledger?: number
}

/** Thrown when the chain (or its simulation) refuses a transaction, with the reason it gave. */
export class ChainRejected extends Error {
  constructor(
    message: string,
    readonly hash?: string,
    /** The simulation's diagnostic events, when the refusal came from a simulation. */
    readonly events?: unknown[],
  ) {
    super(message)
    this.name = 'ChainRejected'
  }
}

/**
 * Submit a contract call whose authorization is already signed (`auth`), with someone else
 * paying the network fee. The account that authorized it (a passkey smart account, say) holds
 * no XLM and signs no transaction envelope.
 *
 * Route 1: OpenZeppelin Channels, if OZ_RELAYER_API_KEY is set. Channels builds the envelope
 * from a pool of channel accounts and pays the fee.
 * Route 2: Swipe's own sponsor account becomes the transaction source and pays the fee.
 *
 * Channels can be slow to answer about a call it did send, so route 2 may offer one that already
 * landed. An approval works once: the chain refuses the second, and the first is the answer.
 */
export async function submitSponsored(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  sponsor: Keypair,
): Promise<Submitted> {
  // The one paying the fee signs the transaction, and that signature would also approve an entry
  // left to "whoever sends this". A caller could then spend the sponsor's own money.
  const payer = sponsor.publicKey()
  if (auth.map(entryAddress).some((a) => a === null || a === payer))
    throw new ChainRejected('every approval must be signed by the account it is for')
  const started = Date.now()
  try {
    return await viaEither(func, auth, sponsor)
  } catch (err) {
    if (!(err instanceof ChainRejected) || !USED.test(err.message)) throw err
    const first = await landed(func, auth, started).catch(() => null)
    if (!first) throw err
    return first
  }
}

/** What a refusal says when the same approval got there first, in the simulation or in the ledger. */
const USED = /Error\(Auth, ExistingValue\)|^failed on chain/

/** Whether a transaction is this call with these very signatures. Each signature works only once. */
function carries(
  envelope: xdr.TransactionEnvelope,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
): boolean {
  const sent = TransactionBuilder.fromXdr(envelope.toXdr('base64'), network.passphrase)
  const [op] = (sent instanceof FeeBumpTransaction ? sent.innerTransaction : sent).operations
  if (op?.type !== 'invokeHostFunction' || op.func.toXdr('base64') !== func.toXdr('base64'))
    return false
  const carried = new Set((op.auth ?? []).map((a) => a.toXdr('base64')))
  return auth.length > 0 && auth.every((a) => carried.has(a.toXdr('base64')))
}

/**
 * The transaction that carried exactly this signed transfer since `since`, for when its answer was
 * lost. Null means none did, up to the latest ledger. It looks only at transfers between the two
 * accounts, so it stays exact however busy the network is.
 */
export async function findSend(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  since: number,
): Promise<string | null> {
  if (func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a transfer')
  const { contractAddress, args } = func.invokeContract
  const [from, to] = args.slice(0, 2).map((a) => accountOf(Address.fromScVal(a).toString()))
  if (!from || !to) throw new Error('not a transfer')
  const topic = (a: string) => new Address(a).toScVal().toXdr('base64')
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [Address.fromScAddress(contractAddress).toString()],
      topics: [[xdr.ScVal.scvSymbol('transfer').toXdr('base64'), topic(from), topic(to), '**']],
    },
  ]
  const [latest, health] = await Promise.all([server().getLatestLedger(), server().getHealth()])
  const back = Math.ceil((Date.now() - since) / 4000) + 10
  const startLedger = latest.sequence - back
  if (startLedger < health.oldestLedger) throw new Error('too long ago to look up')
  const looked = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 40; page++) {
    const got: rpc.Api.GetEventsResponse = await server().getEvents(
      cursor ? { filters, cursor, limit: 100 } : { filters, startLedger, limit: 100 },
    )
    for (const e of got.events) {
      if (looked.has(e.txHash)) continue
      looked.add(e.txHash)
      const tx = await server().getTransaction(e.txHash)
      if (tx.status === 'SUCCESS' && carries(tx.envelopeXdr, func, auth)) return e.txHash
    }
    // A full page may have more behind it, and one answer covers only so many ledgers.
    if (got.events.length < 100 && ledgerOf(got.cursor) >= latest.sequence) return null
    if (!got.cursor || got.cursor === cursor) return null
    cursor = got.cursor
  }
  throw new Error('too many transfers to look through')
}

/** The ledger an event cursor has read up to: its first part is the ledger, 32 bits up. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split('-')[0] ?? '0') >> 32n)

/** The transaction that carried exactly this signed call since `started`, if one succeeded. */
async function landed(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  started: number,
): Promise<Submitted | null> {
  // Ledgers close about every five seconds. Start a little early rather than miss it.
  const back = Math.ceil((Date.now() - started) / 4000) + 4
  const startLedger = (await server().getLatestLedger()).sequence - back
  let cursor: string | undefined
  for (let page = 0; page < 60; page++) {
    const got = await server().getTransactions(
      cursor ? { pagination: { cursor, limit: 200 } } : { startLedger, pagination: { limit: 200 } },
    )
    for (const t of got.transactions) {
      if (t.status !== 'SUCCESS') continue
      if (carries(t.envelopeXdr, func, auth))
        return { hash: t.txHash, route: 'channels', ledger: t.ledger }
    }
    if (got.transactions.length < 200) return null
    cursor = got.cursor
  }
  return null
}

async function viaEither(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  sponsor: Keypair,
): Promise<Submitted> {
  const key = process.env.OZ_RELAYER_API_KEY
  if (key) {
    try {
      return await viaChannels(func, auth, key)
    } catch (err) {
      // A refusal from the contract is final; anything else (Channels down, pool busy) falls
      // back to our own sponsor.
      if (err instanceof ChainRejected) throw err
      console.warn(`channels unavailable, using own sponsor: ${(err as Error).message}`)
    }
  }
  return viaSponsor(func, auth, sponsor)
}

async function viaChannels(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  apiKey: string,
): Promise<Submitted> {
  const client = new ChannelsClient({
    baseUrl: process.env.OZ_RELAYER_URL || `https://channels.openzeppelin.com/${network.name}`,
    apiKey,
  })
  let res: Awaited<ReturnType<ChannelsClient['submitSorobanTransaction']>>
  try {
    res = await client.submitSorobanTransaction({
      func: func.toXdr('base64'),
      auth: auth.map((a) => a.toXdr('base64')),
    })
  } catch (err) {
    const e = err as { message: string; errorDetails?: unknown; code?: string }
    const detail = JSON.stringify(e.errorDetails ?? '')
    // Channels reports a refusal by the contract or the account's auth check as a simulation
    // or on-chain failure. Those are final; retrying elsewhere would only fail again.
    if (
      /SIMULATION_FAILED|ONCHAIN_FAILED|enforce simulation|Error\((Contract|Auth)/i.test(
        `${e.message} ${e.code} ${detail}`,
      )
    )
      throw new ChainRejected(`${e.message} ${detail}`)
    throw err
  }
  if (!res.hash) throw new Error(`channels returned no hash (status ${res.status})`)
  const done = await waitFor(res.hash)
  return { hash: res.hash, route: 'channels', ledger: done.ledger }
}

const viaSponsor = (
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  sponsor: Keypair,
) =>
  // With the signed auth in place, the simulation counts the signature checks.
  sendFrom(sponsor, () => Operation.invokeHostFunction({ func, auth }))

/**
 * Call a contract with a classic account as the one acting; that account's signature also
 * authorizes the call (e.g. a business account creating an invoice, or the sponsor moving its own
 * USDC). Returns the hash; throws ChainRejected if the contract refuses.
 */
export const invokeAs = (
  signer: Keypair,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Submitted> =>
  sendFrom(signer, () =>
    Operation.invokeContractFunction({
      contract,
      function: method,
      args,
      source: signer.publicKey(),
    }),
  )

/** The most Swipe offers for a place in the next ledger, in stroops. */
const INCLUSION_FEE = '1000000'

/** The transaction never entered the network: its number was taken, or it arrived too late. */
class NeverIn extends Error {}

/** Build, simulate, sign and send one contract call, paid for by `payer`, when its turn comes. */
async function sendFrom(payer: Keypair, operation: () => xdr.Operation): Promise<Submitted> {
  const source = leastBusy(payer)
  return inTurn(source.publicKey(), async () => {
    for (let attempt = 1; ; attempt++) {
      const tx = new TransactionBuilder(await server().getAccount(source.publicKey()), {
        fee: INCLUSION_FEE,
        networkPassphrase: network.passphrase,
      })
        .addOperation(operation())
        .setTimeout(60)
        .build()
      const sim = await simulate(tx)
      if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
      const prepared = rpc.assembleTransaction(tx, sim).build()
      try {
        return await send(signFor(prepared, source, payer, INCLUSION_FEE))
      } catch (err) {
        if (!(err instanceof NeverIn)) throw err
        // Another process used the same number. It was never in, so sending anew can't pay twice.
        if (attempt === 4) throw new ChainRejected(err.message)
        await pause(1500)
      }
    }
  })
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function send(tx: Transaction | FeeBumpTransaction): Promise<Submitted> {
  for (let asked = 1; ; asked++) {
    const sent = await server().sendTransaction(tx)
    if (sent.status === 'ERROR') {
      const why = refusal(sent.errorResult)
      if (why === 'txBadSeq' || why === 'txTooLate') throw new NeverIn(`rejected on submit: ${why}`)
      throw new ChainRejected(`rejected on submit: ${sent.errorResult?.toXdr('base64')}`, sent.hash)
    }
    // The account already has one waiting for the next ledger. The same transaction is offered
    // again until there is room; it can't land twice.
    if (sent.status === 'TRY_AGAIN_LATER') {
      if (asked === 20) throw new Error('the network is too busy to take this transaction')
      await pause(2000)
      continue
    }
    const done = await waitFor(sent.hash)
    return { hash: sent.hash, route: 'sponsor', ledger: done.ledger }
  }
}

/** Why the network turned a transaction away; for a fee paid by another, why the inner one was. */
function refusal(result: xdr.TransactionResult | undefined): string | undefined {
  const r = result?.result
  return r?.type === 'txFeeBumpInnerFailed' ? r.innerResultPair.result.result.type : r?.type
}

/** Sent, but not seen in a ledger in time. It may still land: ask again with `txState`. */
export class Unconfirmed extends Error {
  constructor(readonly hash: string) {
    super(`transaction ${hash} not found after 30s`)
    this.name = 'Unconfirmed'
  }
}

/** Where a transaction stands. `unknown`: not in any ledger the RPC remembers. */
export async function txState(hash: string): Promise<'success' | 'failed' | 'unknown'> {
  const { status } = await server().getTransaction(hash)
  return status === 'SUCCESS' ? 'success' : status === 'FAILED' ? 'failed' : 'unknown'
}

/** Wait until a transaction is in a closed ledger. Throws ChainRejected if it failed there. */
export async function waitFor(hash: string): Promise<{ ledger: number }> {
  const res = await server().pollTransaction(hash, { attempts: 30, sleepStrategy: () => 1000 })
  if (res.status === 'SUCCESS') return { ledger: res.ledger }
  if (res.status === 'FAILED') throw new ChainRejected(`failed on chain`, hash)
  throw new Unconfirmed(hash)
}

/** The wasm hash (hex) a deployed contract runs, 'sac' for an asset contract, or null if none. */
export async function contractWasm(id: string): Promise<string | 'sac' | null> {
  let instance: Awaited<ReturnType<rpc.Server['getContractInstance']>>
  try {
    instance = await server().getContractInstance(id)
  } catch (err) {
    // Only "not found" means there is no contract; an RPC that is down says nothing about it.
    if ((err as { code?: number }).code === 404) return null
    throw err
  }
  const exec = instance.executable
  if (exec.type === 'contractExecutableStellarAsset') return 'sac'
  if (exec.type === 'contractExecutableWasm') return exec.wasmHash.toXdr('hex')
  return null
}
