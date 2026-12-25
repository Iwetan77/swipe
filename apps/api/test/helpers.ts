import type { ChainPort } from '../src/chain-port.js'
import type { Deps } from '../src/context.js'
import { openDb } from '../src/db/index.js'

/** A chain that records calls instead of touching the network. */
export function fakeChain(overrides: Partial<ChainPort> = {}) {
  const calls: { fn: string; args: unknown[] }[] = []
  /** A call that is recorded and answers `result`. */
  const recorded =
    <T>(fn: string, result: T) =>
    async (...args: unknown[]) => {
      calls.push({ fn, args })
      return result
    }
  const chain: ChainPort = {
    createInvoice: recorded('createInvoice', { hash: 'h-create' }),
    cancelInvoice: recorded('cancelInvoice', { hash: 'h-cancel' }),
    readInvoice: async () => null,
    checkInvoicingKey: async () => true,
    preparePay: async () => ({ func: 'AAAA', auth: [], latestLedger: 1 }),
    submitSponsored: recorded('submitSponsored', { hash: 'h-pay', route: 'test', ledger: 7 }),
    settleInvoice: recorded('settleInvoice', { paid: true as const, hash: 'h-settle' }),
    creditOnce: recorded('creditOnce', { credited: true as const, hash: 'h-credit' }),
    prepareSend: recorded('prepareSend', { func: 'CCCC', auth: [], latestLedger: 100 }),
    classicRecipient: async () => ({ exists: true, takesUsdc: true, needsMemo: false }),
    usdcOf: async () => 25_000_000n,
    contractWasm: async () => null,
    txState: async () => 'unknown',
    findSend: async () => null,
    sendTestDollars: recorded('sendTestDollars', { hash: 'h-faucet' }),
    readSpendKey: async () => null,
    readKeyRule: async () => null,
    payWithKey: recorded('payWithKey', { hash: 'h-key' }),
    allKeysFrozen: async () => false,
    prepareOwnerAction: recorded('prepareOwnerAction', {
      func: 'AAAA',
      auth: [],
      latestLedger: 100,
    }),
    preparePayout: recorded('preparePayout', { func: 'BBBB', auth: [], latestLedger: 100 }),
    readPayoutResults: async () => null,
    findPayout: async () => null,
    cctpAttestation: async () => null,
    cctpMint: recorded('cctpMint', { hash: 'h-mint' }),
    cctpNonceUsed: async () => false,
    cctpHead: async () => 1000,
    cctpBurns: async () => [],
    latestLedger: async () => 1_000,
    ...overrides,
  }
  return { chain, calls }
}

export function testDeps(chain: ChainPort, now = () => 1_800_000_000_000): Deps {
  return { db: openDb(':memory:'), chain, poke: () => {}, publish: () => {}, now }
}

export const ACCOUNT = 'CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ'
