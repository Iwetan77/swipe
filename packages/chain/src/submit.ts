import { ChannelsClient } from '@openzeppelin/relayer-plugin-channels'
import {
  Account,
  type Keypair,
  Operation,
  rpc,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk'
import { network } from './network.js'

export const server = () => new rpc.Server(network.rpcUrl)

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

/**
 * Simulate with retries. The public testnet RPC sometimes answers "preflight queue full"
 * (-32004) or a 429/503 under load; those are worth retrying, anything else is not.
 */
export async function simulate(
  tx: Parameters<rpc.Server['simulateTransaction']>[0],
): Promise<rpc.Api.SimulateTransactionResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await server().simulateTransaction(tx)
    } catch (err) {
      const e = err as { code?: number; message?: string; response?: { status?: number } }
      const busy =
        e.code === -32004 ||
        /queue full|rate limit/i.test(e.message ?? '') ||
        e.response?.status === 429 ||
        e.response?.status === 503
      if (!busy || attempt >= 5) throw err
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt))
    }
  }
}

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
 */
export async function submitSponsored(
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

async function viaSponsor(
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  sponsor: Keypair,
): Promise<Submitted> {
  const s = server()
  const source = await s.getAccount(sponsor.publicKey())
  const tx = new TransactionBuilder(source, {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(60)
    .build()
  // Simulate with the signed auth in place, so resources include the signature checks.
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  const prepared = rpc.assembleTransaction(tx, sim).build()
  prepared.sign(sponsor)
  return send(prepared, 'sponsor')
}

/**
 * Call a contract with a classic account as the transaction source; that account's signature
 * also authorizes the call (e.g. a business account creating an invoice, or the sponsor moving
 * its own USDC). Returns the hash; throws ChainRejected if the contract refuses.
 */
export async function invokeAs(
  signer: Keypair,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Submitted> {
  const s = server()
  const source = await s.getAccount(signer.publicKey())
  const tx = new TransactionBuilder(source, {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  const prepared = rpc.assembleTransaction(tx, sim).build()
  prepared.sign(signer)
  return send(prepared, 'sponsor')
}

async function send(
  tx: ReturnType<TransactionBuilder['build']>,
  route: SponsorRoute,
): Promise<Submitted> {
  const sent = await server().sendTransaction(tx)
  if (sent.status === 'ERROR')
    throw new ChainRejected(`rejected on submit: ${sent.errorResult?.toXdr('base64')}`, sent.hash)
  const done = await waitFor(sent.hash)
  return { hash: sent.hash, route, ledger: done.ledger }
}

/** Wait until a transaction is in a closed ledger. Throws ChainRejected if it failed there. */
export async function waitFor(hash: string): Promise<{ ledger: number }> {
  const res = await server().pollTransaction(hash, { attempts: 30, sleepStrategy: () => 1000 })
  if (res.status === 'SUCCESS') return { ledger: res.ledger }
  if (res.status === 'FAILED') throw new ChainRejected(`failed on chain`, hash)
  throw new Error(`transaction ${hash} not found after 30s`)
}

/** The wasm hash (hex) a deployed contract runs, 'sac' for an asset contract, or null if none. */
export async function contractWasm(id: string): Promise<string | 'sac' | null> {
  let instance: Awaited<ReturnType<rpc.Server['getContractInstance']>>
  try {
    instance = await server().getContractInstance(id)
  } catch {
    return null
  }
  const exec = instance.executable
  if (exec.type === 'contractExecutableStellarAsset') return 'sac'
  if (exec.type === 'contractExecutableWasm') return exec.wasmHash.toXdr('hex')
  return null
}
