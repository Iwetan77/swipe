import { existsSync } from 'node:fs'
import type { NextConfig } from 'next'

// One .env for the whole repo: load it when the web app starts from apps/web.
for (const p of ['../../.env', '.env']) if (existsSync(p)) process.loadEnvFile(p)

const network = (process.env.STELLAR_NETWORK ?? 'testnet').trim().toLowerCase()

const config: NextConfig = {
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
