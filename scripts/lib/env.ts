import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { Keypair } from '@stellar/stellar-sdk'

/** Load `.env` (if present) into process.env. Values already set in the shell win. */
export function loadEnv(path = '.env') {
  if (existsSync(path)) process.loadEnvFile(path)
}

export const RPC_URL = () => process.env.STELLAR_RPC_URL ?? 'https://soroban-testnet.stellar.org'
export const HORIZON_URL = () =>
  process.env.STELLAR_HORIZON_URL ?? 'https://horizon-testnet.stellar.org'
export const PASSPHRASE = () =>
  process.env.STELLAR_NETWORK_PASSPHRASE ?? 'Test SDF Network ; September 2015'

/**
 * A testnet secret from `.env`, or a new key that is funded by Friendbot and written to `.env`
 * (which git ignores). Testnet only: this never runs against mainnet.
 */
export async function testnetKey(name: string): Promise<Keypair> {
  const existing = process.env[name]
  if (existing) return Keypair.fromSecret(existing)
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
