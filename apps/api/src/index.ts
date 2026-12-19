import { serve } from '@hono/node-server'
import { createApp, type Listeners, publisher } from './app.js'
import { liveChain } from './chain-live.js'
import { config } from './config.js'
import type { Deps } from './context.js'
import { openDb } from './db/index.js'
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
  }
  const watcher = startWatcher(deps, { intervalMs: config.watchIntervalMs })
  poke = watcher.poke
  const worker = startWebhookWorker(deps)
  const server = serve({ fetch: createApp(deps, listeners).fetch, port: config.port }, (info) =>
    console.log(`swipe api on http://localhost:${info.port}`),
  )
  const shutdown = () => {
    watcher.stop()
    worker.stop()
    server.close()
    db.sqlite.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
