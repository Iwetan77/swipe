import { existsSync, readFileSync, writeFileSync } from 'node:fs'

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
  network: 'testnet'
  contracts: Record<string, { id: string; wasmHash: string; deployTx: string; at: string }>
  external: Record<string, string>
  transactions: Record<string, TxRecord>
  rejections: Record<string, RejectionRecord>
}

const FILE = 'DEPLOYMENTS.json'

export function readDeployments(): Deployments {
  if (!existsSync(FILE))
    return { network: 'testnet', contracts: {}, external: {}, transactions: {}, rejections: {} }
  const d = JSON.parse(readFileSync(FILE, 'utf8')) as Deployments
  d.external ??= {}
  d.transactions ??= {}
  d.rejections ??= {}
  return d
}

export function writeDeployments(d: Deployments) {
  writeFileSync(FILE, `${JSON.stringify(d, null, 2)}\n`)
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
