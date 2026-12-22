/**
 * Reads the selected network's deployments file and confirms against that network that every contract exists (and runs the
 * wasm we recorded), and every transaction hash exists with the outcome we claim. Exits 1 on
 * the first thing it can't confirm, so a stale or made-up entry fails loudly.
 */
import { rpc } from '@stellar/stellar-sdk'
import { readDeployments } from './lib/deployments.js'
import { HORIZON_URL, loadEnv, RPC_URL } from './lib/env.js'
import { readmeProofIsCurrent } from './lib/readme-proof.js'

loadEnv()
const server = new rpc.Server(RPC_URL())
const d = readDeployments()
const failures: string[] = []
const ok = (msg: string) => console.log(`  ok  ${msg}`)
const fail = (msg: string) => {
  failures.push(msg)
  console.log(`  !!  ${msg}`)
}

/** The wasm hash a deployed contract runs, 'sac' for an asset contract, or null if none exists. */
async function contractWasm(id: string): Promise<string | null | 'sac'> {
  let instance: Awaited<ReturnType<typeof server.getContractInstance>>
  try {
    instance = await server.getContractInstance(id)
  } catch {
    return null
  }
  const exec = instance.executable
  if (exec.type === 'contractExecutableStellarAsset') return 'sac'
  if (exec.type === 'contractExecutableWasm') return exec.wasmHash.toXdr('hex')
  return null
}

/** Whether a transaction exists on testnet and succeeded. Horizon keeps full history. */
async function txOutcome(hash: string): Promise<'success' | 'failed' | 'missing'> {
  const res = await fetch(`${HORIZON_URL()}/transactions/${hash}`)
  if (res.status === 404) {
    // Horizon may lag a few seconds behind; RPC knows about the last ~7 days.
    const t = await server.getTransaction(hash)
    if (t.status === 'SUCCESS') return 'success'
    if (t.status === 'FAILED') return 'failed'
    return 'missing'
  }
  if (!res.ok) throw new Error(`horizon ${res.status} for ${hash}`)
  const body = (await res.json()) as { successful: boolean }
  return body.successful ? 'success' : 'failed'
}

console.log(`network: ${d.network}  rpc: ${RPC_URL()}`)

console.log('contracts')
if (Object.keys(d.contracts).length === 0) fail('no contracts recorded')
for (const [name, c] of Object.entries(d.contracts)) {
  const wasm = await contractWasm(c.id)
  if (wasm === null) fail(`${name} ${c.id} not found on chain`)
  else if (wasm !== c.wasmHash) fail(`${name} ${c.id} runs wasm ${wasm}, recorded ${c.wasmHash}`)
  else ok(`${name} ${c.id} runs ${c.wasmHash.slice(0, 12)}…`)
  const deployed = await txOutcome(c.deployTx)
  if (deployed !== 'success') fail(`${name} deploy tx ${c.deployTx} is ${deployed}`)
  else ok(`${name} deploy tx ${c.deployTx.slice(0, 12)}…`)
}

console.log('asset contracts')
for (const key of ['usdcSac', 'eurcSac'] as const) {
  const id = d.external[key]
  if (!id) continue
  const kind = await contractWasm(id)
  if (kind !== 'sac') fail(`${key} ${id} is not a deployed Stellar Asset Contract`)
  else ok(`${key} ${id}`)
}

console.log('transactions')
for (const [key, t] of Object.entries(d.transactions)) {
  const outcome = await txOutcome(t.hash)
  if (outcome !== 'success') fail(`${key} ${t.hash} is ${outcome}`)
  else ok(`${key} ${t.hash.slice(0, 12)}… ${t.what}`)
}

console.log('rejections (payments the chain must refuse)')
for (const [key, r] of Object.entries(d.rejections)) {
  if (!r.hash) {
    ok(`${key}: refused in simulation (${r.reason}); no transaction to look up`)
    continue
  }
  const outcome = await txOutcome(r.hash)
  if (outcome !== 'failed') fail(`${key} ${r.hash} should have failed on chain, is ${outcome}`)
  else ok(`${key} ${r.hash.slice(0, 12)}… failed on chain: ${r.reason}`)
}

if (d.network === 'testnet') {
  console.log('README')
  if (readmeProofIsCurrent(d)) ok('its contracts and transactions are the ones checked above')
  else fail('its "On the chain" section does not match DEPLOYMENTS.json')
}

if (failures.length) {
  console.error(`\nverify:onchain: ${failures.length} problem(s)`)
  process.exit(1)
}
console.log(`\nverify:onchain: everything recorded is on ${d.network}`)
