import type { xdr } from '@stellar/stellar-sdk'
import type {
  Attested,
  BurnSeen,
  CctpSource,
  Credited,
  KeyRule,
  OnChainInvoice,
  OwnerAction,
  PayoutLine,
  PayoutLineResult,
  SendTerms,
  Settled,
  SpendKeyState,
} from '@swipe/chain'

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
  /** An invoice as the registry has it; null if it has none by that number. */
  readInvoice(merchant: string, id: bigint): Promise<OnChainInvoice | null>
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
  /** The transaction that carried exactly this signed send since `since`; null if none did. */
  findSend(
    func: xdr.HostFunction,
    auth: xdr.SorobanAuthorizationEntry[],
    since: number,
  ): Promise<string | null>
  /** Where a transaction stands on the chain. */
  txState(hash: string): Promise<'success' | 'failed' | 'unknown'>
  /** Pay an open invoice from Swipe's own balance. Safe to repeat: it can be paid only once. */
  settleInvoice(terms: {
    merchant: string
    id: bigint
    token: string
    amount: bigint
  }): Promise<Settled>
  /** Pay USDC to an account from Swipe's own balance, at most once for each `batch`. */
  creditOnce(batch: bigint, to: string, amount: bigint): Promise<Credited>
  /** Build a USDC transfer out of an account; its owner signs the returned auth entries. */
  prepareSend(terms: SendTerms): Promise<{ func: string; auth: string[]; latestLedger: number }>
  /** What a classic (G...) account can take. */
  classicRecipient(
    address: string,
  ): Promise<{ exists: boolean; takesUsdc: boolean; needsMemo: boolean }>
  /** USDC an account holds, in base units. */
  usdcOf(account: string): Promise<bigint>
  /** The wasm hash a contract runs ('sac' for an asset contract), or null if it doesn't exist. */
  contractWasm(id: string): Promise<string | null>
  /** Testnet only: send test USDC to an account from the sponsor. */
  sendTestDollars(to: string, units: bigint): Promise<{ hash: string }>
  /** A spend key's state in the spend policy (rules, freeze, spend, approvals); null if none. */
  readSpendKey(account: string, ruleId: number): Promise<SpendKeyState | null>
  /** Rule `ruleId` on the account (its signers, contract, policies, expiry); null if none. */
  readKeyRule(account: string, ruleId: number): Promise<KeyRule | null>
  /** Pay out of an account with one of its limited keys, fee sponsored. Its rules decide. */
  payWithKey(p: {
    account: string
    ruleId: number
    secret: string
    token: string
    to: string
    amount: bigint
  }): Promise<{ hash: string }>
  /** Whether the owner has frozen every key on the account. */
  allKeysFrozen(account: string): Promise<boolean>
  /** Build an owner action on the spend policy; the owner signs the returned auth entries. */
  prepareOwnerAction(
    account: string,
    action: OwnerAction,
  ): Promise<{ func: string; auth: string[]; latestLedger: number }>
  /** Build a payout-batch `pay` call from the account; the owner signs the returned auth. */
  preparePayout(
    account: string,
    batch: bigint,
    token: string,
    lines: PayoutLine[],
  ): Promise<{ func: string; auth: string[]; latestLedger: number }>
  /** The transaction that ran this batch, if it has run; its hash is null once it is forgotten. */
  findPayout(account: string, batch: bigint, since: number): Promise<{ hash: string | null } | null>
  /** Each line's result in a payout transaction; null while the transaction is unknown. */
  readPayoutResults(
    hash: string,
    account: string,
    batch: bigint,
  ): Promise<{ ledger: number; lines: PayoutLineResult[] } | null>
  /** Circle's attestation for a CCTP burn; null while Circle hasn't seen it. */
  cctpAttestation(sourceDomain: number, txHash: string): Promise<Attested | null>
  /** Submit Circle's forwarder mint for an attested message, fee sponsored. */
  cctpMint(message: string, attestation: string): Promise<{ hash: string }>
  /** Has Stellar already received this CCTP message (anyone may submit it)? */
  cctpNonceUsed(nonce: string): Promise<boolean>
  /** The latest block (on Solana, slot) of a CCTP source chain. */
  cctpHead(source: CctpSource): Promise<number>
  /** Burns to Stellar through Circle's forwarder in a block range on a source chain. */
  cctpBurns(source: CctpSource, fromBlock: number, toBlock: number): Promise<BurnSeen[]>
  /** The latest closed ledger. */
  latestLedger(): Promise<number>
}

export interface ScopedBusiness {
  account: string
  ruleId: number
  secret: string
}
