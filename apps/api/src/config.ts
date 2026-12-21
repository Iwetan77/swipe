import { existsSync } from 'node:fs'
import { Keypair } from '@stellar/stellar-sdk'

// Load the repo's .env when started from the repo root or from apps/api.
for (const p of ['.env', '../../.env']) if (existsSync(p)) process.loadEnvFile(p)

export const config = {
  port: Number(process.env.API_PORT ?? 8787),
  publicUrl: process.env.API_URL ?? 'http://localhost:8787',
  webUrl: process.env.WEB_URL ?? 'http://localhost:3000',
  databasePath: process.env.DATABASE_PATH ?? './data/swipe.db',
  /** How long a payment intent stays payable. */
  intentTtlSeconds: Number(process.env.INTENT_TTL_SECONDS ?? 30 * 60),
  /** How often the watcher asks the chain for new events, in ms. */
  watchIntervalMs: Number(process.env.WATCH_INTERVAL_MS ?? 2000),
  /** How often to look for USDC sent from other chains (CCTP); 0 turns it off. */
  cctpIntervalMs: Number(process.env.CCTP_INTERVAL_MS ?? 15_000),
  sponsorSecret: process.env.SWIPE_SPONSOR_SECRET ?? '',
  /** Daya off-ramp. With all of url, key, customer and chain set, cash-outs go to Daya. */
  daya: {
    url: process.env.DAYA_API_URL ?? '',
    apiKey: process.env.DAYA_API_KEY ?? '',
    customerId: process.env.DAYA_CUSTOMER_ID ?? '',
    chain: process.env.DAYA_CHAIN ?? '',
    webhookSecret: process.env.DAYA_WEBHOOK_SECRET ?? '',
  },
}

/** The account that pays network fees when Channels can't. */
export function sponsorKeypair(): Keypair {
  if (!config.sponsorSecret) throw new Error('SWIPE_SPONSOR_SECRET is not set (run pnpm setup)')
  return Keypair.fromSecret(config.sponsorSecret)
}
