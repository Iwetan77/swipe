import type { xdr } from '@stellar/stellar-sdk'

/**
 * Everything the API asks of the chain, behind one interface: the real implementation talks
 * to Stellar; unit tests pass a fake. Amounts are base units; ids are u64.
 */
export interface ChainPort {
  /** Create the registry invoice through the business's scoped invoicing key. */
  createInvoice(
    business: ScopedBusiness,
    invoice: { id: bigint; token: string; amount: bigint; expiresAt: bigint },
  ): Promise<{ hash: string }>
  cancelInvoice(business: ScopedBusiness, id: bigint): Promise<{ hash: string }>
  /** Prove the business added our invoicing key: a signed dry run must pass. */
  checkInvoicingKey(business: ScopedBusiness): Promise<boolean>
  /** Build `pay` for a payer and return the unsigned auth entries to sign. */
  preparePay(
    payer: string,
    terms: { merchant: string; id: bigint; token: string; amount: bigint },
  ): Promise<{ func: string; auth: string[]; latestLedger: number }>
  /** Submit a signed call with the fee sponsored. */
  submitSponsored(
    func: xdr.HostFunction,
    auth: xdr.SorobanAuthorizationEntry[],
  ): Promise<{ hash: string; route: string; ledger?: number }>
  /** The wasm hash a contract runs ('sac' for an asset contract), or null if it doesn't exist. */
  contractWasm(id: string): Promise<string | null>
  /** Testnet only: send test USDC to an account from the sponsor. */
  sendTestDollars(to: string, units: bigint): Promise<{ hash: string }>
}

export interface ScopedBusiness {
  account: string
  ruleId: number
  secret: string
}
