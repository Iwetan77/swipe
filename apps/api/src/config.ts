import { existsSync } from 'node:fs'
import { Keypair } from '@stellar/stellar-sdk'
import { isMainnet } from '@swipe/chain'

// Load the repo's .env when started from the repo root or from apps/api.
for (const p of ['.env', '../../.env']) if (existsSync(p)) process.loadEnvFile(p)

export const config = {
  // Hosts name the port in PORT.
  port: Number(process.env.API_PORT || process.env.PORT || 8787),
  webUrl: (process.env.WEB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
  databasePath: process.env.DATABASE_PATH ?? './data/swipe.db',
  /** How long a payment intent stays payable. */
  intentTtlSeconds: Number(process.env.INTENT_TTL_SECONDS ?? 30 * 60),
  /** How often the watcher asks the chain for new events, in ms. */
  watchIntervalMs: Number(process.env.WATCH_INTERVAL_MS ?? 2000),
  /**
   * Testnet only: every day, week and month of a subscription lasts this many seconds, so a
   * renewal can be watched. 0 for real ones.
   */
  subscriptionSeconds: isMainnet ? 0 : Number(process.env.SUBSCRIPTION_SECONDS ?? 0),
  /** How often to look for USDC sent from other chains (CCTP); 0 turns it off. */
  cctpIntervalMs: Number(process.env.CCTP_INTERVAL_MS ?? 15_000),
  /** Shared with the web server, so the API believes the visitor address it passes on. */
  proxySecret: process.env.PROXY_SECRET ?? '',
  /** A header the host's edge sets to the caller's address, e.g. cf-connecting-ip. */
  clientIpHeader: process.env.CLIENT_IP_HEADER ?? '',
  /** The most accounts that can get test dollars in one day (testnet only). */
  faucetPerDay: Number(process.env.FAUCET_PER_DAY || 300),
  /** This server's public address, if it should keep itself awake on a host that sleeps. */
  keepAwakeUrl: (process.env.KEEP_AWAKE_URL ?? '').replace(/\/$/, ''),
  sponsorSecret: process.env.SWIPE_SPONSOR_SECRET ?? '',
  /** Helper accounts, so this many people are served at once. Each holds 1 XLM. */
  helpers: Number(process.env.SWIPE_HELPERS || 4),
  /** NEAR Intents (1Click): turns coins from other chains into USDC on Stellar. Mainnet only. */
  near: {
    apiKey: process.env.NEAR_INTENTS_API_KEY ?? '',
    /** Swipe's NEAR Intents account, where a swap that fails is refunded. Needed to turn it on. */
    refundAccount: process.env.NEAR_INTENTS_REFUND_ACCOUNT ?? '',
  },
  /** Daya off-ramp. With all of url, key, customer and chain set, cash-outs go to Daya. */
  daya: {
    url: process.env.DAYA_API_URL ?? '',
    apiKey: process.env.DAYA_API_KEY ?? '',
    customerId: process.env.DAYA_CUSTOMER_ID ?? '',
    chain: process.env.DAYA_CHAIN ?? '',
    /** Where naira paid by customers becomes USDC; empty leaves it in the balance on Daya. */
    settlementAddress: process.env.DAYA_SETTLEMENT_ADDRESS ?? '',
    settlementChain: process.env.DAYA_SETTLEMENT_CHAIN || 'BASE',
    webhookSecret: process.env.DAYA_WEBHOOK_SECRET ?? '',
  },
}

/** Whether this server is on the internet, rather than on someone's laptop. */
export const isHosted = !['localhost', '127.0.0.1'].includes(new URL(config.webUrl).hostname)

/** The account that pays network fees when Channels can't. */
export function sponsorKeypair(): Keypair {
  if (!config.sponsorSecret) throw new Error('SWIPE_SPONSOR_SECRET is not set (run pnpm setup)')
  return Keypair.fromSecret(config.sponsorSecret)
}
