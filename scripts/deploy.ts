/**
 * Build and deploy Swipe's contracts to testnet, and record their ids in DEPLOYMENTS.json.
 *
 *   pnpm deploy:contracts            deploy every contract not yet deployed with this wasm
 *   pnpm deploy:contracts --force    redeploy everything
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readDeployments, writeDeployments } from './lib/deployments.js'
import { loadEnv, PASSPHRASE, RPC_URL, testnetKey } from './lib/env.js'

/** Contract name in DEPLOYMENTS.json -> cargo package (wasm file name uses underscores). */
const CONTRACTS: Record<string, string> = {
  invoiceRegistry: 'invoice-registry',
}

const ASSETS = {
  usdc: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  eurc: 'EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO',
}

loadEnv()
const force = process.argv.includes('--force')
const deployer = await testnetKey('SWIPE_DEPLOYER_SECRET')
const net = ['--rpc-url', RPC_URL(), '--network-passphrase', PASSPHRASE()]

/** Run the stellar CLI and return stdout. */
function stellar(args: string[]): string {
  return stellarWithLog(args).out
}

/** Run the stellar CLI; stdout is the result, stderr is its log (which carries the tx hash). */
function stellarWithLog(args: string[]): { out: string; log: string } {
  const r = spawnSync('stellar', args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`stellar ${args.slice(0, 2).join(' ')} failed:\n${r.stderr}`)
  return { out: r.stdout.trim(), log: r.stderr }
}

console.log('building contracts…')
execFileSync('stellar', ['contract', 'build'], { cwd: 'contracts', stdio: 'inherit' })

const d = readDeployments()
for (const [name, pkg] of Object.entries(CONTRACTS)) {
  const wasm = `contracts/target/wasm32v1-none/release/${pkg.replaceAll('-', '_')}.wasm`
  const wasmHash = createHash('sha256').update(readFileSync(wasm)).digest('hex')
  if (!force && d.contracts[name]?.wasmHash === wasmHash) {
    console.log(`${name}: already deployed with this wasm (${d.contracts[name].id})`)
    continue
  }
  const { out: id, log } = stellarWithLog([
    'contract',
    'deploy',
    '--wasm',
    wasm,
    '--source-account',
    deployer.secret(),
    ...net,
  ])
  // The CLI logs an explorer link to the deploy transaction: .../tx/<hash>.
  const tx = /\/tx\/([0-9a-f]{64})/.exec(log)?.[1]
  if (!tx) throw new Error(`could not find the deploy transaction hash in:\n${log}`)
  d.contracts[name] = { id, wasmHash, deployTx: tx, at: new Date().toISOString() }
  console.log(`${name}: ${id} (tx ${tx})`)
}

// Record the asset contracts we pay in, derived from code + issuer, so nobody trusts a pasted id.
for (const [key, asset] of Object.entries(ASSETS))
  d.external[`${key}Sac`] = stellar(['contract', 'id', 'asset', '--asset', asset, ...net])
d.external.usdcAsset = ASSETS.usdc
d.external.eurcAsset = ASSETS.eurc
d.external.deployer = deployer.publicKey()
writeDeployments(d)
console.log('wrote DEPLOYMENTS.json')
