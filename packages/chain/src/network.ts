import testnetDeployments from '../../../DEPLOYMENTS.json' with { type: 'json' }
import mainnetDeployments from '../../../DEPLOYMENTS.mainnet.json' with { type: 'json' }

/**
 * Which Stellar network Swipe runs on: `STELLAR_NETWORK=testnet` (the default) or `mainnet`.
 * Each network has its own contract ids (DEPLOYMENTS.json / DEPLOYMENTS.mainnet.json), asset
 * issuers and RPC. Mainnet has to be chosen on purpose: no Friendbot, real money, and the
 * smart-account contracts and kit are not independently audited.
 */
export type NetworkName = 'testnet' | 'mainnet'

/** The cookie a browser keeps its chosen network in (Settings sets it). Not a secret. */
export const NETWORK_COOKIE = 'swipe_network'

const asName = (v: string | null | undefined): NetworkName | undefined => {
  const n = v?.trim().toLowerCase()
  return n === 'testnet' || n === 'mainnet' ? n : undefined
}

/** The network a server process runs on, or a browser falls back to. */
export const defaultNetwork: NetworkName = (() => {
  const v = process.env.STELLAR_NETWORK ?? process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'testnet'
  const n = asName(v)
  if (!n) throw new Error(`STELLAR_NETWORK must be testnet or mainnet, not "${v}"`)
  return n
})()

// The web app's RPC for each network. Next inlines these by name, so each is read literally.
const browserRpc: Record<NetworkName, string | undefined> = {
  testnet: process.env.NEXT_PUBLIC_STELLAR_RPC_URL_TESTNET,
  mainnet: process.env.NEXT_PUBLIC_STELLAR_RPC_URL_MAINNET,
}

/**
 * A server process (API, scripts, the web server) runs on one network: STELLAR_NETWORK. A
 * browser can switch: a payment link names its network (`/pay/:id?network=mainnet`, `/p/:link`, `/l/:link`; a link
 * without one is testnet), and the dashboard uses the network chosen in Settings. Choosing
 * mainnet in a browser that has no mainnet RPC configured falls back to the default.
 */
export const networkName: NetworkName = (() => {
  // This package has no DOM types: read the page through a narrow view of the global.
  const page = globalThis as {
    location?: { pathname: string; search: string }
    document?: { cookie: string }
  }
  if (!page.location || !page.document) return defaultNetwork
  const onPayLink = /^\/(pay|p|l)\//.test(page.location.pathname)
  const chosen = onPayLink
    ? (asName(new URLSearchParams(page.location.search).get('network')) ?? 'testnet')
    : asName(page.document.cookie.match(new RegExp(`(?:^|;\\s*)${NETWORK_COOKIE}=([a-z]+)`))?.[1])
  if (!chosen) return defaultNetwork
  return chosen === 'mainnet' && !browserRpc.mainnet ? defaultNetwork : chosen
})()

export const isMainnet = networkName === 'mainnet'

interface NetworkConfig {
  rpcUrl: string
  horizonUrl: string
  passphrase: string
  explorer: string
  /** Native XLM asset contract; used only to show an account holds zero XLM. */
  xlmSac: string
  /** OpenZeppelin stellar-accounts v0.8.0, as published by smart-account-kit. Not audited. */
  smartAccounts: {
    accountWasmHash: string
    webauthnVerifier: string
    ed25519Verifier: string
    spendingLimitPolicy: string
  }
}

const NETWORKS: Record<NetworkName, NetworkConfig> = {
  testnet: {
    rpcUrl: 'https://soroban-testnet.stellar.org',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    passphrase: 'Test SDF Network ; September 2015',
    explorer: 'https://stellar.expert/explorer/testnet',
    xlmSac: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
    smartAccounts: {
      accountWasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
      webauthnVerifier: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
      ed25519Verifier: 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4',
      spendingLimitPolicy: 'CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5',
    },
  },
  mainnet: {
    // SDF runs no public mainnet RPC: set STELLAR_RPC_URL to a provider you trust.
    rpcUrl: '',
    horizonUrl: 'https://horizon.stellar.org',
    passphrase: 'Public Global Stellar Network ; September 2015',
    explorer: 'https://stellar.expert/explorer/public',
    xlmSac: 'CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA',
    smartAccounts: {
      accountWasmHash: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
      webauthnVerifier: 'CB7HENHJ7NF34I5FFXQK7D5I3WWQRGB5O5XO77D3NXMT7LM7LOKRQ5YR',
      ed25519Verifier: 'CBOOZV2BK5OETGL4Q4KGEBESPRLJFN7DOFWDT7OZGLD7EQEZUVOWUEMC',
      spendingLimitPolicy: 'CDB2CVES2QMAL73US4EEAM43B4V3MBEP4K6I2UM7XZ25O4GGQE5CY3UG',
    },
  },
}

const base = NETWORKS[networkName]

export const network = {
  name: networkName,
  rpcUrl: process.env.STELLAR_RPC_URL || browserRpc[networkName] || base.rpcUrl,
  horizonUrl: process.env.STELLAR_HORIZON_URL || base.horizonUrl,
  passphrase: base.passphrase,
  explorer: base.explorer,
} as const

if (!network.rpcUrl) throw new Error('STELLAR_RPC_URL is required on mainnet')

export const smartAccounts = base.smartAccounts

const deployments = isMainnet ? mainnetDeployments : testnetDeployments
const contractId = (name: string): string => {
  const c = (deployments.contracts as Record<string, { id: string } | undefined>)[name]
  if (!c) throw new Error(`${name} is not deployed on ${networkName} (run pnpm deploy:contracts)`)
  return c.id
}

/** Swipe's own contracts that are not deployed on this network yet (empty when ready). */
export const missingContracts = (): string[] =>
  ['invoiceRegistry', 'spendPolicy', 'payoutBatch'].filter(
    (name) => !(deployments.contracts as Record<string, unknown>)[name],
  )

/** The block explorer for either network, for links shown next to a chosen network. */
export const explorers: Record<NetworkName, string> = {
  testnet: NETWORKS.testnet.explorer,
  mainnet: NETWORKS.mainnet.explorer,
}

/** Contract ids for the selected network, recorded by `pnpm deploy:contracts`. */
export const contracts = {
  get invoiceRegistry() {
    return contractId('invoiceRegistry')
  },
  get spendPolicy() {
    return contractId('spendPolicy')
  },
  get payoutBatch() {
    return contractId('payoutBatch')
  },
  usdc: deployments.external.usdcSac,
  eurc: deployments.external.eurcSac,
  xlm: base.xlmSac,
} as const

/** Classic assets behind the asset contracts (code:issuer), for trustlines and DEX paths. */
export const assets = {
  usdc: deployments.external.usdcAsset,
  eurc: deployments.external.eurcAsset,
} as const

export const txUrl = (hash: string) => `${network.explorer}/tx/${hash}`
