/**
 * Gate for money in from other chains (Circle CCTP), against Base Sepolia and Stellar testnet:
 *
 *   - a payer on Base Sepolia burns USDC with the hook Swipe gives for a business's account;
 *   - nobody tells Swipe: its watcher sees the burn on Base Sepolia, fetches Circle's
 *     attestation, checks the message pays that business through Circle's forwarder, and submits
 *     the mint on Stellar (fee sponsored);
 *   - the business's USDC on Stellar goes up by exactly the burned amount less Circle's fee.
 *
 * Needs CCTP_EVM_SECRET in .env: a testnet-only key with Base Sepolia ETH for gas and USDC from
 * https://faucet.circle.com.
 */
import '../lib/load-env.js'
import {
  CCTP_SOURCES,
  contracts,
  createPasskeyAccount,
  passkeyKit,
  tokenBalance,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe, toBaseUnits } from '@swipe/sdk'
import { createPublicClient, createWalletClient, erc20Abi, http, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import { startApi } from '../lib/api-process.js'
import { recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const step = (s: string) => console.log(`\n> ${s}`)
let stop = () => {}
function check(ok: boolean, what: string): asserts ok {
  if (!ok) {
    console.error(`FAIL: ${what}`)
    stop()
    process.exit(1)
  }
  console.log(`  ok  ${what}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const AMOUNT = 500_000n // 0.50 USDC (6 decimals on Base)
const src = CCTP_SOURCES.baseSepolia

const secret = process.env.CCTP_EVM_SECRET
if (!secret?.startsWith('0x')) {
  console.error(
    'CCTP_EVM_SECRET is not set: add a testnet-only EVM key to .env (see .env.example).',
  )
  process.exit(1)
}
const payer = privateKeyToAccount(secret as `0x${string}`)
const base = createPublicClient({ chain: baseSepolia, transport: http(src.rpc) })
const wallet = createWalletClient({ account: payer, chain: baseSepolia, transport: http(src.rpc) })

step(`a payer on Base Sepolia: ${payer.address}`)
const [eth, usdc] = await Promise.all([
  base.getBalance({ address: payer.address }),
  base.readContract({
    address: src.usdc,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [payer.address],
  }),
])
console.log(`  ${Number(eth) / 1e18} ETH, ${Number(usdc) / 1e6} USDC`)
check(
  eth > 0n && usdc >= AMOUNT,
  `the payer has Base Sepolia ETH for gas and at least 0.50 USDC (fund ${payer.address}: ETH from a Base Sepolia faucet, USDC from https://faucet.circle.com)`,
)

// The API's CCTP watcher looks every 5 s here (15 s by default).
const api = await startApi(8794, { CCTP_INTERVAL_MS: '5000' })
stop = api.stop
const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')

step('a business with a passkey account on Stellar, registered with Swipe')
const kit = passkeyKit(new VirtualPasskey())
const biz = await createPasskeyAccount(kit, `cctp-${Date.now()}`, sponsor)
const reg = await Swipe.register(
  { name: 'Ada Bakery', account: biz.contractId },
  { baseUrl: api.url },
)
const call = async <T>(path: string, json?: unknown) => {
  const res = await fetch(`${api.url}${path}`, {
    method: json === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${reg.api_key}`, 'content-type': 'application/json' },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
  const body = (await res.json()) as T & { error?: { message: string } }
  if (!res.ok) throw new Error(`${path}: ${res.status} ${body.error?.message}`)
  return body
}
console.log(`  business ${biz.contractId}`)

step('Swipe says how to send it USDC from another chain')
const how = await call<{
  destination_domain: number
  mint_recipient: `0x${string}`
  destination_caller: `0x${string}`
  hook_data: `0x${string}`
  min_finality_threshold: number
}>('/v1/cctp')
check(how.destination_domain === 27, 'to Stellar (domain 27) through Circle’s forwarder')

// Circle's fee for a fast transfer from Base Sepolia to Stellar, in basis points.
const fees = (await (
  await fetch(`https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/${src.domain}/27`)
).json()) as { finalityThreshold: number; minimumFee: number }[]
const bps = fees.find((f) => f.finalityThreshold === how.min_finality_threshold)?.minimumFee ?? 100
const maxFee = (AMOUNT * BigInt(Math.ceil(bps * 100))) / 1_000_000n + 1n
console.log(`  fast transfer fee: ${bps} bps, max fee ${Number(maxFee) / 1e6} USDC`)

step('the payer burns 0.50 USDC on Base Sepolia with the hook')
const before = await tokenBalance(contracts.usdc, biz.contractId, sponsor.publicKey())
const approve = await wallet.writeContract({
  address: src.usdc,
  abi: erc20Abi,
  functionName: 'approve',
  args: [src.tokenMessenger, AMOUNT],
})
await base.waitForTransactionReceipt({ hash: approve })
const burnTx = await wallet.writeContract({
  address: src.tokenMessenger,
  abi: parseAbi([
    'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
  ]),
  functionName: 'depositForBurnWithHook',
  args: [
    AMOUNT,
    how.destination_domain,
    how.mint_recipient,
    src.usdc,
    how.destination_caller,
    maxFee,
    how.min_finality_threshold,
    how.hook_data,
  ],
})
const receipt = await base.waitForTransactionReceipt({ hash: burnTx })
check(receipt.status === 'success', `burned on Base Sepolia: ${src.explorer}/tx/${burnTx}`)

step('nobody tells Swipe: its watcher sees the burn, waits for Circle, and mints on Stellar')
type Arrival = {
  status: string
  source_tx: string
  amount: string | null
  fee: string | null
  mint_tx: string | null
  problem: string | null
}
let claim: Arrival | undefined
for (let i = 0; i < 120 && claim?.status !== 'arrived' && claim?.status !== 'refused'; i++) {
  await sleep(5000)
  const list = await call<{ data: Arrival[] }>('/v1/cctp/arrivals')
  claim = list.data.find((a) => a.source_tx === burnTx.toLowerCase())
  if (i % 6 === 5)
    console.log(`  ${claim ? `seen, ${claim.status}` : 'not seen yet'}… ${claim?.problem ?? ''}`)
}
check(claim?.status === 'arrived', `arrived on Stellar (${claim?.problem ?? 'no problems'})`)
check(!!claim.mint_tx, 'Swipe submitted the mint itself')
const after = await tokenBalance(contracts.usdc, biz.contractId, sponsor.publicKey())
const arrived = after - before
check(
  arrived > 0n && Number(arrived) / 1e7 === Number(claim.amount),
  `the business holds $${claim.amount} more USDC on Stellar (fee $${claim.fee})`,
)
check(
  arrived + toBaseUnits(claim.fee ?? '0') === AMOUNT * 10n,
  'what arrived and the fee add up to the $0.50 that was burned',
)
recordTx(
  'cctpIn',
  claim.mint_tx as string,
  'USDC burned on Base Sepolia, minted to a Swipe account on Stellar via CCTP',
)
console.log(`  ${txUrl(claim.mint_tx as string)}`)

api.stop()
console.log('\ncctp: passed')
