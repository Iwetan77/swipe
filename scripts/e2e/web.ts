/**
 * Phase 4 gate: the web app end to end on testnet, in a real browser with virtual passkey
 * devices. An owner sets up a business and takes a payment on the Charge screen; a customer pays on the
 * hosted checkout by swiping; Charge flips to Paid and the dashboard tape updates live.
 * Screenshots land in e2e/shots, which git ignores. The README's own are in docs/screenshots.
 */
import '../lib/load-env.js'
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { startApi } from '../lib/api-process.js'

// Override when something else on the machine already listens on 8799.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8799)
const WEB_PORT = 3100
const WEB_URL = `http://localhost:${WEB_PORT}`
const API_URL = `http://localhost:${API_PORT}`

const step = (s: string) => console.log(`\nweb: ${s}`)

// An older server still holding the port would be tested in place of this one.
if (
  await fetch(WEB_URL).then(
    () => true,
    () => false,
  )
) {
  console.error(`web: something is already running on port ${WEB_PORT}. Stop it first.`)
  process.exit(1)
}

step('building the web app')
const build = spawnSync('pnpm', ['--filter', '@swipe/web', 'build'], {
  stdio: 'inherit',
  env: { ...process.env, API_URL },
})
if (build.status !== 0) process.exit(build.status ?? 1)

step('starting the API on a fresh database')
const api = await startApi(API_PORT, { WEB_URL })

step('starting the web app')
const web: ChildProcess = spawn(
  'pnpm',
  ['--filter', '@swipe/web', 'exec', 'next', 'start', '--port', String(WEB_PORT)],
  {
    env: { ...process.env, API_URL, PORT: String(WEB_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process group: pnpm starts Next, which starts the server, and all three must stop.
    detached: true,
  },
)
web.stderr?.on('data', (c: Buffer) => process.stderr.write(`    [web] ${c}`))
let up = false
for (let i = 0; i < 120 && !up; i++) {
  try {
    up = (await fetch(`${WEB_URL}/`)).ok
  } catch {}
  if (!up) await new Promise((r) => setTimeout(r, 500))
}

let code = 1
try {
  if (!up) throw new Error('web app did not start')
  step('running the browser test')
  // `pnpm e2e:web apps` runs only e2e/apps.spec.ts.
  const run = spawnSync('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, WEB_URL, API_URL },
  })
  code = run.status ?? 1
} finally {
  if (web.pid) process.kill(-web.pid, 'SIGTERM')
  api.stop()
}
console.log(code === 0 ? '\nweb: passed' : '\nweb: FAILED')
process.exit(code)
