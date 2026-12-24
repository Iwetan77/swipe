/**
 * Copies the coin and network logos the top-up list uses into the web app.
 *
 *   npm pack @web3icons/core @web3icons/common     (then unpack both)
 *   tsx scripts/coin-logos.ts <core>/package <common>/package
 *
 * The logos are web3icons' (MIT, https://github.com/0xa3k5/web3icons). Coins are matched by their
 * CoinGecko id, never by symbol: symbols are copied all the time, and a stranger's coin must not
 * wear a known coin's logo. A coin without a match gets its first letter instead.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const [core, common] = process.argv.slice(2)
if (!core || !common) throw new Error('usage: coin-logos.ts <core package> <common package>')

/** Our chain codes, and the picture for each: a network's own, or its coin's. */
const NETWORKS: Record<string, string> = {
  btc: 'bitcoin',
  eth: 'ethereum',
  sol: 'solana',
  tron: 'tron',
  bsc: 'binance-smart-chain',
  base: 'base',
  arb: 'arbitrum-one',
  pol: 'polygon',
  avax: 'avalanche',
  op: 'optimism',
  ton: 'ton',
  sui: 'sui',
  aptos: 'aptos',
  xrp: 'xrp',
  ltc: 'litecoin',
  cardano: 'cardano',
  near: 'near-protocol',
  starknet: 'starknet',
  bera: 'berachain',
  gnosis: 'gnosis',
  scroll: 'scroll',
  monad: 'monad',
  stellar: 'stellar',
}
/** Chains the set has no network picture for: their coin's id. */
const BY_COIN: Record<string, string> = {
  doge: 'dogecoin',
  bch: 'bitcoin-cash',
  zec: 'zcash',
  dash: 'dash',
}

/** The packages are read as text, never run. */
const svgIn = (file: string, title: string) => {
  const js = readFileSync(`${core}/dist/svgs/${file}.svg.js`, 'utf8')
  const svg = /['"`](<svg[\s\S]*<\/svg>)['"`]/.exec(js)?.[1]
  if (!svg || /<script|\son\w+=|javascript:|<foreignObject|href="(?!#)/i.test(svg))
    throw new Error(`${file}: not a plain picture`)
  return `${svg.replace(' class="web3icons"', '').replace(/^<svg[^>]*>/, (tag) => `${tag}<title>${title}</title>`)}\n`
}
const files = new Map<string, string>()
const meta = readFileSync(`${common}/dist/metadata/tokens.js`, 'utf8')
for (const m of meta.matchAll(/\{id:"([^"]+)",filePath:"token:([^"]+)"/g))
  files.set(m[1] as string, m[2] as string)

const out = 'apps/web/public/logos'
mkdirSync(`${out}/coins`, { recursive: true })
mkdirSync(`${out}/networks`, { recursive: true })

const listed = (await (await fetch('https://1click.chaindefuser.com/v0/tokens')).json()) as {
  coingeckoId?: string
}[]
const coins: string[] = []
for (const id of new Set(listed.map((t) => t.coingeckoId).filter((x) => x !== undefined))) {
  const file = files.get(id)
  if (!file || !/^[a-z0-9-]+$/.test(id)) continue
  try {
    writeFileSync(`${out}/coins/${id}.svg`, svgIn(`tokens/background/${file}`, id))
    coins.push(id)
  } catch (err) {
    console.warn(`skipped ${id}: ${(err as Error).message.slice(0, 80)}`)
  }
}
for (const [code, name] of Object.entries(NETWORKS))
  writeFileSync(`${out}/networks/${code}.svg`, svgIn(`networks/background/${name}`, name))
for (const [code, id] of Object.entries(BY_COIN))
  writeFileSync(`${out}/networks/${code}.svg`, svgIn(`tokens/background/${files.get(id)}`, id))

writeFileSync(
  'apps/web/src/lib/logos.ts',
  `/** Which logos public/logos holds. Written by scripts/coin-logos.ts. */
export const COIN_LOGOS = new Set(${JSON.stringify(coins.sort())})
export const NETWORK_LOGOS = new Set(${JSON.stringify([...Object.keys(NETWORKS), ...Object.keys(BY_COIN)].sort())})
`,
)
console.log(
  `${coins.length} coins, ${Object.keys(NETWORKS).length + Object.keys(BY_COIN).length} networks`,
)
