import {
  type FeeBumpTransaction,
  hash,
  Keypair,
  Operation,
  type Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk'
import { network } from './network.js'
import { server } from './rpc.js'

/*
 * The network takes one contract transaction at a time from an account, each numbered after the
 * last. Two people paying at the same moment through one fee account would collide, so work from
 * an account waits its turn, and a server opens a few helper accounts to serve several at once.
 */

const lines = new Map<string, Promise<unknown>>()

/** How much work is waiting or running, by account. */
const waiting = new Map<string, number>()

/** Run `work` once everything already in line for `account` has finished, however that went. */
export function inTurn<T>(account: string, work: () => Promise<T>): Promise<T> {
  waiting.set(account, (waiting.get(account) ?? 0) + 1)
  const mine = (lines.get(account) ?? Promise.resolve()).then(work).finally(() => {
    waiting.set(account, (waiting.get(account) ?? 1) - 1)
  })
  lines.set(
    account,
    mine.catch(() => {}),
  )
  return mine
}

/** Helper accounts by the account that opened them. */
const helpers = new Map<string, Keypair[]>()

/** The account to number a transaction from: the least busy helper, or the payer without any. */
export function leastBusy(payer: Keypair): Keypair {
  const pool = helpers.get(payer.publicKey()) ?? []
  const load = (k: Keypair) => waiting.get(k.publicKey()) ?? 0
  return pool.reduce<Keypair | null>((a, b) => (a && load(a) <= load(b) ? a : b), null) ?? payer
}

/** The payer's helpers, always the same ones: their keys are derived from its own. */
export const helperKeys = (payer: Keypair, count: number): Keypair[] =>
  Array.from({ length: count }, (_, i) =>
    Keypair.fromRawEd25519Seed(
      hash(Buffer.concat([payer.rawSecretKey(), Buffer.from(`swipe helper ${i}`)])),
    ),
  )

/**
 * Open the payer's helpers and use them from now on. Each needs 1 XLM once, which the network
 * holds as its reserve; the payer still pays every fee. A helper signs nothing but its number in
 * line: it holds no dollars and has no say over anyone's account.
 */
export async function openHelpers(payer: Keypair, count: number): Promise<number> {
  const keys = helperKeys(payer, count)
  const s = server()
  const missing: Keypair[] = []
  for (const k of keys) if (!(await exists(k.publicKey()))) missing.push(k)
  if (missing.length)
    await inTurn(payer.publicKey(), async () => {
      const builder = new TransactionBuilder(await s.getAccount(payer.publicKey()), {
        fee: '10000',
        networkPassphrase: network.passphrase,
      }).setTimeout(60)
      for (const k of missing)
        builder.addOperation(
          Operation.createAccount({ destination: k.publicKey(), startingBalance: '1' }),
        )
      const tx = builder.build()
      tx.sign(payer)
      const sent = await s.sendTransaction(tx)
      if (sent.status !== 'PENDING') throw new Error(`helper accounts not opened: ${sent.status}`)
      const done = await s.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 })
      if (done.status !== 'SUCCESS') throw new Error(`helper accounts not opened: ${done.status}`)
    })
  helpers.set(payer.publicKey(), keys)
  return missing.length
}

async function exists(address: string): Promise<boolean> {
  try {
    await server().getAccount(address)
    return true
  } catch (err) {
    if (/not found/i.test((err as Error).message)) return false
    throw err
  }
}

/** Sign for the numbering account and the one acting, with the fee charged to `payer`. */
export function signFor(
  tx: Transaction,
  source: Keypair,
  payer: Keypair,
  inclusionFee: string,
): Transaction | FeeBumpTransaction {
  tx.sign(source)
  if (source.publicKey() === payer.publicKey()) return tx
  // The network refuses a signature nothing asks for, so the payer signs the inner transaction
  // only when it is the one acting there. Its fee is signed for below either way.
  if (tx.operations.some((o) => o.source === payer.publicKey())) tx.sign(payer)
  const bumped = TransactionBuilder.buildFeeBumpTransaction(
    payer,
    inclusionFee,
    tx,
    network.passphrase,
  )
  bumped.sign(payer)
  return bumped
}
