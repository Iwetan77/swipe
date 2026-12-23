import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Start the real API (watcher and webhook worker included) on its own port with a fresh
 * database, and wait until /health answers. With API_BUILT set, start the built file a host runs. Logs go to this process's output, prefixed.
 */
export async function startApi(port: number, extraEnv: Record<string, string> = {}) {
  // A stranger on this port would answer for ours, and the gate would test the wrong server.
  const taken = await fetch(`http://localhost:${port}/health`).then(
    () => true,
    () => false,
  )
  if (taken) throw new Error(`something already answers on port ${port}; stop it first`)
  const dir = mkdtempSync(join(tmpdir(), 'swipe-e2e-'))
  const child: ChildProcess = spawn(
    process.execPath,
    process.env.API_BUILT
      ? ['apps/api/dist/index.mjs']
      : ['--import', 'tsx', 'apps/api/src/index.ts'],
    {
      env: {
        ...process.env,
        API_PORT: String(port),
        API_URL: `http://localhost:${port}`,
        DATABASE_PATH: join(dir, 'swipe.db'),
        WATCH_INTERVAL_MS: '1500',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  // However this process ends, a crash included, the server goes with it.
  process.on('exit', () => child.kill('SIGTERM'))
  const prefix = (chunk: Buffer) => {
    for (const line of chunk.toString().split('\n')) if (line) console.log(`    [api] ${line}`)
  }
  child.stdout?.on('data', prefix)
  child.stderr?.on('data', prefix)
  const url = `http://localhost:${port}`
  for (let i = 0; i < 180; i++) {
    if (child.exitCode !== null) throw new Error(`api exited with ${child.exitCode}`)
    try {
      if ((await fetch(`${url}/health`)).ok)
        return { url, dbDir: dir, stop: () => child.kill('SIGTERM') }
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  child.kill('SIGTERM')
  throw new Error('api did not start within 90s')
}
