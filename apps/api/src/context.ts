import type { ChainPort } from './chain-port.js'
import type { Db } from './db/index.js'
import type { businesses } from './db/schema.js'
import type { NairaProvider } from './naira/provider.js'
import type { OffRampProvider } from './offramp/provider.js'
import type { TopupProvider } from './topup/provider.js'

/** What every route needs: the database, the chain, and a nudge for the watcher. */
export interface Deps {
  db: Db
  chain: ChainPort
  /** Ask the watcher to look at the chain now (after a payment is submitted). */
  poke: () => void
  /** Called when an intent changes, for live dashboards. */
  publish: (businessId: string, event: { type: string; data: unknown }) => void
  now: () => number
  /** What /health adds about the running process, when there is one. */
  health?: () => Record<string, unknown>
  /** The cash-out provider; by default Daya if configured, else the sandbox. */
  offramp?: OffRampProvider
  /** How coins from other chains come in; null when they can't. By default NEAR Intents or practice. */
  topups?: TopupProvider | null
  /** How customers pay in naira; null when they can't. By default Daya, or practice on testnet. */
  naira?: NairaProvider | null
}

export type Business = typeof businesses.$inferSelect

export type Env = { Variables: { business: Business } }
