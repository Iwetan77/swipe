import { Account, FeeBumpTransaction, Keypair, xdr } from '@stellar/stellar-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const chain = vi.hoisted(() => ({
  answers: [] as { status: string; errorResult?: unknown }[],
  sent: [] as {
    source: string
    sequence: string
    feeSource?: string
    signatures: number
  }[],
  accounts: new Set<string>(),
  running: 0,
  most: 0,
}))

vi.mock('../src/rpc.js', () => ({
  server: () => ({
    getAccount: async (id: string) => {
      if (!chain.accounts.has(id)) throw new Error(`Account not found: ${id}`)
      return new Account(id, String(chain.sent.length))
    },
    simulateTransaction: async () => ({}),
    sendTransaction: async (tx: unknown) => {
      const inner = tx instanceof FeeBumpTransaction ? tx.innerTransaction : (tx as never)
      const { source, sequence, operations, signatures } = inner as {
        signatures: unknown[]
        source: string
        sequence: string
        operations: { type: string; destination?: string }[]
      }
      chain.sent.push({
        source,
        sequence,
        signatures: signatures.length,
        feeSource: tx instanceof FeeBumpTransaction ? tx.feeSource : undefined,
      })
      for (const o of operations)
        if (o.type === 'createAccount') chain.accounts.add(String(o.destination))
      return { hash: `h${chain.sent.length}`, ...(chain.answers.shift() ?? { status: 'PENDING' }) }
    },
    pollTransaction: async () => {
      chain.running++
      chain.most = Math.max(chain.most, chain.running)
      await new Promise((r) => setTimeout(r, 5))
      chain.running--
      return { status: 'SUCCESS', ledger: 1 }
    },
  }),
}))

vi.mock('@stellar/stellar-sdk', async (original) => {
  const sdk = await original<typeof import('@stellar/stellar-sdk')>()
  return {
    ...sdk,
    rpc: {
      ...sdk.rpc,
      Api: { ...sdk.rpc.Api, isSimulationError: () => false },
      // Stands in for adding the simulated footprint.
      assembleTransaction: (tx: unknown) => ({ build: () => tx }),
    },
  }
})

const { invokeAs, submitSponsored } = await import('../src/submit.js')
const { inTurn, openHelpers } = await import('../src/turns.js')
const { contracts } = await import('../src/network.js')

const act = (k: Keypair) => invokeAs(k, contracts.usdc, 'ping', [])

beforeEach(() => {
  chain.answers = []
  chain.sent = []
  chain.most = 0
})

describe('taking turns', () => {
  it('runs work for one account in order, and carries on after a failure', async () => {
    const seen: number[] = []
    const work = (n: number) => () =>
      new Promise<void>((ok, no) =>
        setTimeout(
          () => {
            seen.push(n)
            n === 1 ? no(new Error('refused')) : ok()
          },
          10 - n * 3,
        ),
      )
    const all = await Promise.allSettled([1, 2, 3].map((n) => inTurn('A', work(n))))
    expect(seen).toEqual([1, 2, 3])
    expect(all.map((r) => r.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
  })

  it('sends one at a time from a lone account', async () => {
    const payer = Keypair.random()
    chain.accounts.add(payer.publicKey())
    await Promise.all([act(payer), act(payer), act(payer)])
    expect(chain.sent).toHaveLength(3)
    expect(new Set(chain.sent.map((t) => t.sequence)).size).toBe(3)
    expect(chain.most).toBe(1)
  })

  it('sends several at once through helpers, with the payer still paying', async () => {
    const payer = Keypair.random()
    chain.accounts.add(payer.publicKey())
    expect(await openHelpers(payer, 3)).toBe(3)
    expect(await openHelpers(payer, 3)).toBe(0)
    chain.sent = []
    chain.most = 0
    await Promise.all([act(payer), act(payer), act(payer)])
    expect(new Set(chain.sent.map((t) => t.source)).size).toBe(3)
    expect(chain.sent.every((t) => t.feeSource === payer.publicKey())).toBe(true)
    expect(chain.sent.some((t) => t.source === payer.publicKey())).toBe(false)
    expect(chain.most).toBe(3)
  })

  it('signs only for the accounts the transaction names', async () => {
    const payer = Keypair.random()
    chain.accounts.add(payer.publicKey())
    await openHelpers(payer, 1)
    chain.sent = []
    // The payer calls the contract itself, so its signature is asked for beside the helper's.
    await act(payer)
    // A customer's signed call: the payer only pays, and the network refuses a signature more.
    await submitSponsored(
      xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from('w')),
      [],
      payer,
    )
    expect(chain.sent.map((t) => t.signatures)).toEqual([2, 1])
  })

  it('offers the same transaction again when told to try later', async () => {
    const payer = Keypair.random()
    chain.accounts.add(payer.publicKey())
    chain.answers = [{ status: 'TRY_AGAIN_LATER' }]
    await act(payer)
    expect(chain.sent).toHaveLength(2)
    expect(chain.sent[0]?.sequence).toBe(chain.sent[1]?.sequence)
  })

  it('numbers it anew when the number was taken, and gives up on any other refusal', async () => {
    const payer = Keypair.random()
    chain.accounts.add(payer.publicKey())
    const no = (type: string) => ({
      status: 'ERROR',
      errorResult: { result: { type }, toXdr: () => 'xdr' },
    })
    chain.answers = [no('txBadSeq')]
    await act(payer)
    expect(chain.sent).toHaveLength(2)
    expect(chain.sent[0]?.sequence).not.toBe(chain.sent[1]?.sequence)
    chain.answers = [no('txInsufficientBalance')]
    await expect(act(payer)).rejects.toThrow('rejected on submit')
    expect(chain.sent).toHaveLength(3)
  })
})
