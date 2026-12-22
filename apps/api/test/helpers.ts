import type { ChainPort } from '../src/chain-port.js'
import type { Deps } from '../src/context.js'
import { openDb } from '../src/db/index.js'

/** A chain that records calls instead of touching the network. */
export function fakeChain(overrides: Partial<ChainPort> = {}) {
  const calls: { fn: string; args: unknown[] }[] = []
  const chain: ChainPort = {
    createInvoice: async (...args) => (
      calls.push({ fn: 'createInvoice', args }), { hash: 'h-create' }
    ),
    cancelInvoice: async (...args) => (
      calls.push({ fn: 'cancelInvoice', args }), { hash: 'h-cancel' }
    ),
    checkInvoicingKey: async () => true,
    preparePay: async () => ({ func: 'AAAA', auth: [], latestLedger: 1 }),
    submitSponsored: async (...args) => (
      calls.push({ fn: 'submitSponsored', args }), { hash: 'h-pay', route: 'test', ledger: 7 }
    ),
    contractWasm: async () => null,
    sendTestDollars: async (...args) => (
      calls.push({ fn: 'sendTestDollars', args }), { hash: 'h-faucet' }
    ),
    readSpendKey: async () => null,
    readKeyRule: async () => null,
    allKeysFrozen: async () => false,
    prepareOwnerAction: async (...args) => (
      calls.push({ fn: 'prepareOwnerAction', args }), { func: 'AAAA', auth: [], latestLedger: 100 }
    ),
    preparePayout: async (...args) => (
      calls.push({ fn: 'preparePayout', args }), { func: 'BBBB', auth: [], latestLedger: 100 }
    ),
    readPayoutResults: async () => null,
    cctpAttestation: async () => null,
    cctpMint: async (...args) => (calls.push({ fn: 'cctpMint', args }), { hash: 'h-mint' }),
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
