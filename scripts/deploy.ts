/**
 * Build and deploy Swipe's contracts to the selected network (STELLAR_NETWORK, default testnet)
 * and record their ids in DEPLOYMENTS.json (or DEPLOYMENTS.mainnet.json).
 *
 *   pnpm deploy:contracts            deploy every contract not yet deployed with this wasm
 *   pnpm deploy:contracts --force    redeploy everything
 *   pnpm deploy:contracts --check    say what it would cost, and send nothing
 *
 * Mainnet spends real XLM, so there it always shows the cost first and stops unless the deployer
 * holds enough and the command says --yes.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Account, Operation, rpc, TransactionBuilder } from '@stellar/stellar-sdk'
import { readDeployments, writeDeployments } from './lib/deployments.js'
import { HORIZON_URL, loadEnv, NETWORK, PASSPHRASE, RPC_URL, testnetKey } from './lib/env.js'

/** Contract name in DEPLOYMENTS.json -> cargo package (wasm file name uses underscores). */
const CONTRACTS: Record<string, string> = {
  invoiceRegistry: 'invoice-registry',
  spendPolicy: 'spend-policy',
  payoutBatch: 'payout-batch',
}

loadEnv()
/** Circle's issuers on each network (checked on Horizon: home_domain, no clawback). */
const ASSETS =
  NETWORK() === 'mainnet'
    ? {
        usdc: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
        eurc: 'EURC:GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2',
      }
    : {
        usdc: 'USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
        eurc: 'EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO',
      }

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

const wasmOf = (pkg: string) =>
  `contracts/target/wasm32v1-none/release/${pkg.replaceAll('-', '_')}.wasm`

/** XLM a deploy needs beyond the uploads: three small contract instances, fees, the reserve. */
const EXTRA_XLM = 5

/** What uploading each contract that isn't there yet would cost, asked of the network itself. */
async function price(names: string[]): Promise<number> {
  const server = new rpc.Server(RPC_URL())
  let total = 0
  for (const name of names) {
    const tx = new TransactionBuilder(new Account(deployer.publicKey(), '0'), {
      fee: '100',
      networkPassphrase: PASSPHRASE(),
    })
      .addOperation(
        Operation.uploadContractWasm({ wasm: readFileSync(wasmOf(CONTRACTS[name] as string)) }),
      )
      .setTimeout(60)
      .build()
    const sim = await server.simulateTransaction(tx)
    if (rpc.Api.isSimulationError(sim)) throw new Error(`${name}: ${sim.error}`)
    const xlm = Number(sim.minResourceFee) / 1e7
    total += xlm
    console.log(`  ${name}: ${xlm.toFixed(2)} XLM`)
  }
  return total
}

const d = readDeployments()
const hashOf = (pkg: string) =>
  createHash('sha256')
    .update(readFileSync(wasmOf(pkg)))
    .digest('hex')
const todo = Object.entries(CONTRACTS)
  .filter(([name, pkg]) => force || d.contracts[name]?.wasmHash !== hashOf(pkg))
  .map(([name]) => name)
const checking = process.argv.includes('--check')
if (checking || (NETWORK() === 'mainnet' && todo.length)) {
  console.log(`${NETWORK()}: ${todo.length} contract(s) to deploy`)
  const need = (await price(todo)) + (todo.length ? EXTRA_XLM : 0)
  const res = await fetch(`${HORIZON_URL()}/accounts/${deployer.publicKey()}`)
  const account = res.ok
    ? ((await res.json()) as { balances: { asset_type: string; balance: string }[] })
    : null
  const have = Number(account?.balances.find((b) => b.asset_type === 'native')?.balance ?? 0)
  console.log(
    `the account must hold about ${need.toFixed(1)} XLM (a little less is spent); ${deployer.publicKey()} holds ${have}`,
  )
  if (checking) process.exit(0)
  if (have < need) throw new Error('the deployer does not hold enough XLM; nothing was sent')
  if (!process.argv.includes('--yes')) {
    console.log('This spends real XLM. Run it again with --yes to deploy.')
    process.exit(0)
  }
}

for (const [name, pkg] of Object.entries(CONTRACTS)) {
  const wasm = wasmOf(pkg)
  const wasmHash = hashOf(pkg)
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
  // Written down at once: if the next one fails, this one is not paid for again.
  writeDeployments(d)
  console.log(`${name}: ${id} (tx ${tx})`)
}

// Record the asset contracts we pay in, derived from code + issuer, so nobody trusts a pasted id.
for (const [key, asset] of Object.entries(ASSETS))
  d.external[`${key}Sac`] = stellar(['contract', 'id', 'asset', '--asset', asset, ...net])
d.external.usdcAsset = ASSETS.usdc
d.external.eurcAsset = ASSETS.eurc
d.external.deployer = deployer.publicKey()
writeDeployments(d)
console.log(`wrote ${NETWORK() === 'mainnet' ? 'DEPLOYMENTS.mainnet.json' : 'DEPLOYMENTS.json'}`)
