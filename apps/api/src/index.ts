import { serve } from '@hono/node-server'
import { isMainnet, network, openHelpers } from '@swipe/chain'
import { createApp, type Listeners, publisher } from './app.js'
import { liveChain } from './chain-live.js'
import { config, isHosted, sponsorKeypair } from './config.js'
import type { Deps } from './context.js'
import { startCryptoWorker } from './crypto/worker.js'
import { warnIfDayaMismatch } from './daya-client.js'
import { openDb } from './db/index.js'
import { startNairaWorker } from './naira/worker.js'
import { startRefundWorker } from './refunds.js'
import { pickNaira } from './routes/naira.js'
import { pickTopups } from './routes/topups.js'
import { startSubscriptionWorker } from './subscriptions.js'
import { startTopupWorker } from './topup/worker.js'
import { startUpkeep } from './upkeep.js'
import { startCctpWatcher } from './watcher/cctp.js'
import { startWatcher } from './watcher/index.js'
import { startWebhookWorker } from './webhooks.js'

/**
 * Open the helper accounts that let several people be served at once. Another transaction from the
 * sponsor can get in the way, so it asks a few times; until they're ready, people take turns.
 */
async function startHelpers() {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await openHelpers(sponsorKeypair(), config.helpers)
      console.log(`swipe api: ${config.helpers} helper accounts ready`)
      return
    } catch (err) {
      console.warn(`helper accounts not ready: ${(err as Error).message}`)
      await new Promise((r) => setTimeout(r, attempt * 10_000).unref())
    }
  }
}

/** Start the API, the chain watcher and the webhook worker in one process. */
export function main() {
  const db = openDb(config.databasePath)
  const listeners: Listeners = new Map()
  let poke = () => {}
  const deps: Deps = {
    db,
    chain: liveChain,
    poke: () => poke(),
    publish: publisher(listeners),
    now: Date.now,
    naira: pickNaira(Date.now),
    topups: pickTopups(Date.now),
    health: () => ({ network: network.name, ...watcher.state() }),
  }
  const watcher = startWatcher(deps, { intervalMs: config.watchIntervalMs })
  poke = watcher.poke
  const worker = startWebhookWorker(deps)
  if (config.sponsorSecret && config.helpers > 0) void startHelpers()
  warnIfDayaMismatch()
  const naira = startNairaWorker(deps, deps.naira ?? null)
  const topups = startTopupWorker(deps, deps.topups ?? null, deps.naira ?? null)
  const coins = startCryptoWorker(deps, deps.topups ?? null)
  const refunds = startRefundWorker(deps)
  const subscriptions = startSubscriptionWorker(deps)
  // CCTP into Stellar is wired for testnet only, for now.
  const cctp =
    !isMainnet && config.cctpIntervalMs > 0
      ? startCctpWatcher(deps, { intervalMs: config.cctpIntervalMs })
      : null
  const upkeep = isHosted ? startUpkeep() : null
  const server = serve({ fetch: createApp(deps, listeners).fetch, port: config.port }, (info) =>
    console.log(`swipe api on http://localhost:${info.port}`),
  )
  const shutdown = () => {
    watcher.stop()
    worker.stop()
    naira.stop()
    topups.stop()
    coins.stop()
    refunds.stop()
    subscriptions.stop()
    cctp?.stop()
    upkeep?.stop()
    server.close()
    db.sqlite.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
