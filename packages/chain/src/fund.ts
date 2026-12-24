import {
  Asset,
  Horizon,
  Keypair,
  Operation,
  type Transaction,
  TransactionBuilder,
} from '@stellar/stellar-sdk'
import { assets, contracts, isMainnet, network } from './network.js'
import { transferFrom } from './registry.js'
import { waitFor } from './submit.js'
import { inTurn } from './turns.js'

const horizon = () => new Horizon.Server(network.horizonUrl)
const usdcAsset = () => {
  const [code, issuer] = assets.usdc.split(':') as [string, string]
  return new Asset(code, issuer)
}

/** Submit through Horizon. When it stops waiting (504) the transaction may still land, so look. */
async function submit(h: Horizon.Server, tx: Transaction) {
  try {
    await h.submitTransaction(tx)
  } catch (err) {
    if ((err as { response?: { status?: number } }).response?.status !== 504) throw err
    await waitFor(Buffer.from(tx.hash()).toString('hex'))
  }
}

/** Fund a testnet account with test XLM from Friendbot. */
export async function friendbot(address: string) {
  if (isMainnet) throw new Error('friendbot exists only on testnet')
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`)
  if (!res.ok && res.status !== 400) throw new Error(`friendbot ${res.status}`)
}

/** What a classic account can take: whether it exists, holds a USDC line, and insists on a memo. */
export async function classicRecipient(
  address: string,
): Promise<{ exists: boolean; takesUsdc: boolean; needsMemo: boolean }> {
  let account: Horizon.AccountResponse
  try {
    account = await horizon().loadAccount(address)
  } catch (err) {
    if ((err as { response?: { status?: number } }).response?.status !== 404) throw err
    return { exists: false, takesUsdc: false, needsMemo: false }
  }
  const [code, issuer] = assets.usdc.split(':')
  return {
    exists: true,
    // An account needs no line for a currency it issues itself.
    takesUsdc:
      address === issuer ||
      account.balances.some(
        (b) =>
          'asset_code' in b &&
          b.asset_code === code &&
          b.asset_issuer === issuer &&
          b.is_authorized !== false,
      ),
    // How exchanges say that money without a memo can't be credited to anyone (SEP-29).
    needsMemo: account.data_attr?.['config.memo_required'] === 'MQ==',
  }
}

/** USDC held by a classic account, in base units (0 if it has no trustline). */
export async function usdcBalance(address: string): Promise<bigint> {
  const account = await horizon().loadAccount(address)
  const [code, issuer] = assets.usdc.split(':')
  const line = account.balances.find(
    (b) => 'asset_code' in b && b.asset_code === code && b.asset_issuer === issuer,
  )
  return line ? toUnits(line.balance) : 0n
}

/**
 * Make sure a classic (G) account holds at least `units` of real testnet USDC: open the
 * trustline if needed, then buy the difference with XLM on the testnet DEX.
 */
export const ensureUsdc = (kp: Keypair, units: bigint) =>
  inTurn(kp.publicKey(), () => buyUsdc(kp, units))

async function buyUsdc(kp: Keypair, units: bigint) {
  if (isMainnet) throw new Error('ensureUsdc buys test dollars and runs only on testnet')
  const h = horizon()
  const usdc = usdcAsset()
  let account = await h.loadAccount(kp.publicKey())
  const hasLine = account.balances.some(
    (b) => 'asset_code' in b && b.asset_code === usdc.code && b.asset_issuer === usdc.issuer,
  )
  if (!hasLine) {
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: network.passphrase,
    })
      .addOperation(Operation.changeTrust({ asset: usdc }))
      .setTimeout(60)
      .build()
    tx.sign(kp)
    await submit(h, tx)
    account = await h.loadAccount(kp.publicKey())
  }
  const have = await usdcBalance(kp.publicKey())
  if (have >= units) return
  const need = units - have
  const tx = new TransactionBuilder(account, { fee: '1000', networkPassphrase: network.passphrase })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: '5000',
        destination: kp.publicKey(),
        destAsset: usdc,
        destAmount: fromUnits(need),
        path: [],
      }),
    )
    .setTimeout(60)
    .build()
  tx.sign(kp)
  try {
    await submit(h, tx)
  } catch (err) {
    const codes = (err as { response?: { data?: { extras?: { result_codes?: unknown } } } })
      .response?.data?.extras?.result_codes
    throw new Error(`could not buy test USDC on the testnet DEX: ${JSON.stringify(codes ?? err)}`)
  }
}

/** "12.5" -> 125000000n for a 7-decimal classic asset. */
function toUnits(s: string): bigint {
  const [w = '0', f = ''] = s.split('.')
  return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, '0').slice(0, 7) || '0')
}
function fromUnits(u: bigint): string {
  return `${u / 10_000_000n}.${(u % 10_000_000n).toString().padStart(7, '0')}`
}

/**
 * Testnet only: give an account `units` of test USDC from the sponsor, buying more for the
 * sponsor on the testnet DEX when it runs low. Real Circle testnet USDC, worth nothing.
 */
export async function sendTestDollars(sponsor: Keypair, to: string, units: bigint) {
  if (isMainnet) throw new Error('test dollars exist only on testnet')
  if ((await usdcBalance(sponsor.publicKey())) < units * 2n) await ensureUsdc(sponsor, units * 20n)
  return transferFrom(sponsor, contracts.usdc, to, units)
}

/**
 * Testnet only: when an account's XLM runs low, add Friendbot's 10,000 to it. Friendbot funds only
 * new accounts, so a throwaway one is funded and merged into this one. The throwaway account is
 * the transaction's source, which leaves this account's sequence number alone.
 */
export async function topUpFromFriendbot(kp: Keypair, below = 2_000): Promise<boolean> {
  if (isMainnet) throw new Error('friendbot exists only on testnet')
  let account: Horizon.AccountResponse
  try {
    account = await horizon().loadAccount(kp.publicKey())
  } catch (err) {
    if ((err as { response?: { status?: number } }).response?.status !== 404) throw err
    // It isn't on this network yet, so Friendbot will fund it directly.
    await friendbot(kp.publicKey())
    return true
  }
  const xlm = Number(account.balances.find((b) => b.asset_type === 'native')?.balance ?? 0)
  if (xlm >= below) return false
  const spare = Keypair.random()
  await friendbot(spare.publicKey())
  const tx = new TransactionBuilder(await horizon().loadAccount(spare.publicKey()), {
    fee: '10000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(Operation.accountMerge({ destination: kp.publicKey() }))
    .setTimeout(60)
    .build()
  tx.sign(spare)
  await submit(horizon(), tx)
  return true
}
