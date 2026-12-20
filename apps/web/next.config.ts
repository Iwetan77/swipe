import { existsSync } from 'node:fs'
import type { NextConfig } from 'next'

// One .env for the whole repo: load it when the web app starts from apps/web.
for (const p of ['../../.env', '.env']) if (existsSync(p)) process.loadEnvFile(p)

const config: NextConfig = {
  transpilePackages: ['@swipe/chain', '@swipe/sdk', '@swipe/ui'],
  env: {
    // The browser learns which network it is on from the same switch as the API.
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.STELLAR_NETWORK ?? 'testnet',
    NEXT_PUBLIC_STELLAR_RPC_URL: process.env.STELLAR_RPC_URL ?? '',
  },
  poweredByHeader: false,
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
