import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Start the real API (watcher and webhook worker included) on its own port with a fresh
 * database, and wait until /health answers. Logs go to this process's output, prefixed.
 */
export async function startApi(port: number, extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'swipe-e2e-'))
  const child: ChildProcess = spawn(
    process.execPath,
    ['--import', 'tsx', 'apps/api/src/index.ts'],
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
  const prefix = (chunk: Buffer) =>
    chunk
      .toString()
      .split('\n')
      .filter(Boolean)
      .forEach((l) => console.log(`    [api] ${l}`))
  child.stdout?.on('data', prefix)
  child.stderr?.on('data', prefix)
  const url = `http://localhost:${port}`
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`api exited with ${child.exitCode}`)
    try {
      if ((await fetch(`${url}/health`)).ok)
        return { url, dbDir: dir, stop: () => child.kill('SIGTERM') }
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  child.kill('SIGTERM')
  throw new Error('api did not start within 30s')
}
