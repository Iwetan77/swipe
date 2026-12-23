import { serve } from '@hono/node-server'
import { isMainnet, network } from '@swipe/chain'
import { createApp, type Listeners, publisher } from './app.js'
import { liveChain } from './chain-live.js'
import { config, isHosted } from './config.js'
import type { Deps } from './context.js'
import { openDb } from './db/index.js'
import { startUpkeep } from './upkeep.js'
import { startCctpWatcher } from './watcher/cctp.js'
import { startWatcher } from './watcher/index.js'
import { startWebhookWorker } from './webhooks.js'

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
    health: () => ({ network: network.name, ...watcher.state() }),
  }
  const watcher = startWatcher(deps, { intervalMs: config.watchIntervalMs })
  poke = watcher.poke
  const worker = startWebhookWorker(deps)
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
