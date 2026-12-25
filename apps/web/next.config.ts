import { existsSync } from 'node:fs'
import type { NextConfig } from 'next'

// One .env for the whole repo: load it when the web app starts from apps/web.
for (const p of ['../../.env', '.env']) if (existsSync(p)) process.loadEnvFile(p)

const network = (process.env.STELLAR_NETWORK ?? 'testnet').trim().toLowerCase()

// The site's one address. Passkeys belong to the address they were made on, so a visitor who
// arrives on another name for the same site (a host's preview link) is sent to this one.
const webUrl = process.env.WEB_URL?.replace(/\/$/, '')
const canonical = webUrl?.startsWith('https://') ? new URL(webUrl).host : null

const config: NextConfig = {
  async redirects() {
    if (!canonical || !webUrl) return []
    return [
      {
        source: '/:path((?!api/|v1/|x402/|health$).*)',
        missing: [{ type: 'host', value: canonical.replaceAll('.', '\\.') }],
        destination: `${webUrl}/:path`,
        permanent: false,
      },
    ]
  },
  transpilePackages: ['@swipe/chain', '@swipe/sdk', '@swipe/ui'],
  env: {
    // The browser's default network is the same switch as the API's; Settings can change it.
    NEXT_PUBLIC_STELLAR_NETWORK: network,
    // An RPC for each network the browser may use: STELLAR_RPC_URL serves the default one.
    NEXT_PUBLIC_STELLAR_RPC_URL_TESTNET:
      (network === 'testnet' ? process.env.STELLAR_RPC_URL : process.env.STELLAR_RPC_URL_TESTNET) ??
      '',
    NEXT_PUBLIC_STELLAR_RPC_URL_MAINNET:
      (network === 'mainnet' ? process.env.STELLAR_RPC_URL : process.env.STELLAR_RPC_URL_MAINNET) ??
      '',
  },
  poweredByHeader: false,
  // The pay link pictures read their letters from disk, which a host's build can't see by itself.
  outputFileTracingIncludes: { '/card/**': ['./assets/fonts/*.ttf'] },
  // The shared packages are TypeScript written for Node (imports end in .js). Webpack maps
  // those to the .ts sources; Turbopack can't yet, so the web app builds with webpack.
  webpack(cfg) {
    cfg.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] }
    // smart-account-kit loads this external-wallet kit only if it is installed. Swipe doesn't use it.
    cfg.resolve.alias = {
      ...cfg.resolve.alias,
      '@creit-tech/stellar-wallets-kit': false,
      '@creit-tech/stellar-wallets-kit/modules/utils': false,
    }
    return cfg
  },
}

export default config
