import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Keypair } from '@stellar/stellar-sdk'

/** Load `.env` (if present) into process.env. Values already set in the shell win. */
export function loadEnv(path = '.env') {
  if (existsSync(path)) process.loadEnvFile(path)
}

/** `STELLAR_NETWORK=testnet` (default) or `mainnet`. */
export const NETWORK = (): 'testnet' | 'mainnet' => {
  const v = (process.env.STELLAR_NETWORK ?? 'testnet').trim().toLowerCase()
  if (v !== 'testnet' && v !== 'mainnet')
    throw new Error(`STELLAR_NETWORK must be testnet or mainnet`)
  return v
}
const MAINNET = () => NETWORK() === 'mainnet'
export const RPC_URL = () => {
  const url =
    process.env.STELLAR_RPC_URL || (MAINNET() ? '' : 'https://soroban-testnet.stellar.org')
  if (!url) throw new Error('STELLAR_RPC_URL is required on mainnet')
  return url
}
export const HORIZON_URL = () =>
  process.env.STELLAR_HORIZON_URL ||
  (MAINNET() ? 'https://horizon.stellar.org' : 'https://horizon-testnet.stellar.org')
export const PASSPHRASE = () =>
  MAINNET() ? 'Public Global Stellar Network ; September 2015' : 'Test SDF Network ; September 2015'

/**
 * A testnet secret from `.env`, or a new key that is funded by Friendbot and written to `.env`
 * (which git ignores). Testnet only: this never runs against mainnet.
 */
export async function testnetKey(name: string): Promise<Keypair> {
  const existing = process.env[name]
  if (existing) return Keypair.fromSecret(existing)
  if (MAINNET())
    throw new Error(`${name} must be set to a funded mainnet secret; nothing is created on mainnet`)
  const kp = Keypair.random()
  await friendbot(kp.publicKey())
  if (!existsSync('.env')) writeFileSync('.env', readFileSync('.env.example', 'utf8'))
  const env = readFileSync('.env', 'utf8')
  if (new RegExp(`^${name}=$`, 'm').test(env))
    writeFileSync('.env', env.replace(new RegExp(`^${name}=$`, 'm'), `${name}=${kp.secret()}`))
  else appendFileSync('.env', `\n${name}=${kp.secret()}\n`)
  process.env[name] = kp.secret()
  console.log(`created and funded ${name} (${kp.publicKey()}), saved to .env`)
  return kp
}

/** Fund a testnet account with 10,000 test XLM. */
export async function friendbot(address: string) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`)
  if (!res.ok && res.status !== 400) throw new Error(`friendbot ${res.status}: ${await res.text()}`)
}
