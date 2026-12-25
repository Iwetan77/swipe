import { existsSync, readFileSync } from 'node:fs'
import { writeReadmeProof } from './readme-proof.js'
import { writeWhole } from './write-whole.js'

/** One recorded transaction: what it proves, and its hash on testnet. */
export interface TxRecord {
  hash: string
  what: string
  at: string
}

/** One recorded expected failure (a payment the chain must reject), with the reason. */
export interface RejectionRecord {
  what: string
  reason: string
  at: string
  hash?: string
}

export interface Deployments {
  network: 'testnet' | 'mainnet'
  contracts: Record<string, { id: string; wasmHash: string; deployTx: string; at: string }>
  external: Record<string, string>
  transactions: Record<string, TxRecord>
  rejections: Record<string, RejectionRecord>
}

/** DEPLOYMENTS.json for testnet, DEPLOYMENTS.mainnet.json for mainnet. */
const FILE =
  (process.env.STELLAR_NETWORK ?? 'testnet').trim().toLowerCase() === 'mainnet'
    ? 'DEPLOYMENTS.mainnet.json'
    : 'DEPLOYMENTS.json'

export function readDeployments(): Deployments {
  if (!existsSync(FILE))
    return {
      network: FILE.includes('mainnet') ? 'mainnet' : 'testnet',
      contracts: {},
      external: {},
      transactions: {},
      rejections: {},
    }
  const d = JSON.parse(readFileSync(FILE, 'utf8')) as Deployments
  d.external ??= {}
  d.transactions ??= {}
  d.rejections ??= {}
  return d
}

export function writeDeployments(d: Deployments) {
  writeWhole(FILE, `${JSON.stringify(d, null, 2)}\n`)
  // The README shows testnet's proofs; keep it in step.
  if (d.network === 'testnet') writeReadmeProof(d)
}

/** Record a transaction under a stable key, e.g. `sponsoredPay`. */
export function recordTx(key: string, hash: string, what: string) {
  const d = readDeployments()
  d.transactions[key] = { hash, what, at: new Date().toISOString() }
  writeDeployments(d)
}

export function recordRejection(key: string, r: Omit<RejectionRecord, 'at'>) {
  const d = readDeployments()
  d.rejections[key] = { ...r, at: new Date().toISOString() }
  writeDeployments(d)
}
