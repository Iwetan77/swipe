/**
 * Packs Swipe's CLI and MCP server into one file with nothing to install, and puts it in
 * public/swipe.tgz: the shape `npx` runs straight from a web address. Built with the site, so what
 * an agent runs is what this commit says.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const web = fileURLToPath(new URL('..', import.meta.url))
const repo = join(web, '../..')
const work = mkdtempSync(join(tmpdir(), 'swipe-agent-'))
const pack = join(work, 'package')
mkdirSync(pack)

await build({
  entryPoints: [join(repo, 'packages/mcp/src/agent.ts')],
  outfile: join(pack, 'swipe.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minify: true,
  legalComments: 'linked',
  // Some of what is bundled still calls require().
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
})
writeFileSync(
  join(pack, 'package.json'),
  JSON.stringify(
    {
      name: 'swipe-agent',
      version: '0.1.0',
      description: 'Pay from a Swipe business account with a key, inside its limits.',
      license: 'Apache-2.0',
      type: 'module',
      bin: { swipe: 'swipe.mjs' },
      engines: { node: '>=22.13' },
    },
    null,
    2,
  ),
)
cpSync(join(repo, 'LICENSE'), join(pack, 'LICENSE'))
execFileSync('tar', ['-czf', join(web, 'public/swipe.tgz'), '-C', work, 'package'])
rmSync(work, { recursive: true })
console.log('packed public/swipe.tgz for agents')
