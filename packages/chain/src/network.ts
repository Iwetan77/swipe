import testnetDeployments from '../../../DEPLOYMENTS.json' with { type: 'json' }
import mainnetDeployments from '../../../DEPLOYMENTS.mainnet.json' with { type: 'json' }

/**
 * Which Stellar network Swipe runs on: `STELLAR_NETWORK=testnet` (the default) or `mainnet`.
 * Each network has its own contract ids (DEPLOYMENTS.json / DEPLOYMENTS.mainnet.json), asset
 * issuers and RPC. Mainnet has to be chosen on purpose: no Friendbot, real money, and the
 * smart-account contracts and kit are not independently audited.
 */
export type NetworkName = 'testnet' | 'mainnet'

export const networkName: NetworkName = (() => {
  const v = (process.env.STELLAR_NETWORK ?? process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'testnet')
    .trim()
    .toLowerCase()
  if (v !== 'testnet' && v !== 'mainnet')
    throw new Error(`STELLAR_NETWORK must be testnet or mainnet, not "${v}"`)
  return v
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
  rpcUrl: process.env.STELLAR_RPC_URL || process.env.NEXT_PUBLIC_STELLAR_RPC_URL || base.rpcUrl,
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

/** Contract ids for the selected network, recorded by `pnpm deploy:contracts`. */
export const contracts = {
  get invoiceRegistry() {
    return contractId('invoiceRegistry')
  },
  get spendPolicy() {
    return contractId('spendPolicy')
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
