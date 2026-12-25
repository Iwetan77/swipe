import {
  Account,
  Address,
  Keypair,
  nativeToScVal,
  Operation,
  type Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const chain = vi.hoisted(() => ({
  refusal: '',
  sent: 0,
  ledger: [] as { status: string; txHash: string; ledger: number; envelopeXdr: unknown }[],
}))

vi.mock('@openzeppelin/relayer-plugin-channels', () => ({
  ChannelsClient: class {
    submitSorobanTransaction = async () => {
      throw new Error('timeout of 30000ms exceeded')
    }
  },
}))
vi.mock('../src/rpc.js', () => ({
  server: () => ({
    getAccount: async (id: string) => new Account(id, '1'),
    simulateTransaction: async () => ({ error: chain.refusal }),
    sendTransaction: async () => {
      chain.sent++
      return { status: 'PENDING', hash: 'again' }
    },
    getLatestLedger: async () => ({ sequence: 1000 }),
    getTransactions: async () => ({ transactions: chain.ledger, cursor: '' }),
  }),
}))

const { submitSponsored } = await import('../src/submit.js')
const { contracts, network } = await import('../src/network.js')

const payer = Keypair.random()
/** Whoever approved the call: never the one paying its fee. */
const signer = Keypair.random()

/** A signed call: the same words each time, and an approval that is new each time. */
function signedCall(nonce: bigint) {
  const op = Operation.invokeContractFunction({
    contract: contracts.usdc,
    function: 'transfer',
    args: [nativeToScVal(1n, { type: 'i128' })],
  })
  const func = envelope(op).operations[0] as Operation.InvokeHostFunction
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(signer.publicKey()).toScAddress(),
        nonce,
        signatureExpirationLedger: 2000,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        (func.func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract,
      ),
      subInvocations: [],
    }),
  })
  return { func: func.func, auth: [auth] }
}

const envelope = (op: xdr.Operation) =>
  new TransactionBuilder(new Account(payer.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(op)
    .setTimeout(60)
    .build() as Transaction

const inLedger = (c: ReturnType<typeof signedCall>, status = 'SUCCESS') => ({
  status,
  txHash: 'first',
  ledger: 998,
  envelopeXdr: envelope(Operation.invokeHostFunction(c)).toEnvelope(),
})

beforeEach(() => {
  process.env.OZ_RELAYER_API_KEY = 'test'
  chain.refusal = 'HostError: Error(Auth, ExistingValue)'
  chain.sent = 0
  chain.ledger = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('a relayer that is slow to answer', () => {
  it('answers with the first copy when it landed after all', async () => {
    const call = signedCall(7n)
    chain.ledger = [inLedger(call)]
    const got = await submitSponsored(call.func, call.auth, payer)
    expect(got).toEqual({ hash: 'first', route: 'channels', ledger: 998 })
    expect(chain.sent).toBe(0)
  })

  it('never takes another approval of the same call, or a failed one, for it', async () => {
    const call = signedCall(7n)
    chain.ledger = [inLedger(signedCall(8n)), inLedger(call, 'FAILED')]
    await expect(submitSponsored(call.func, call.auth, payer)).rejects.toThrow('ExistingValue')
  })

  it('never lends the sponsor’s own approval to a call', async () => {
    const call = signedCall(7n)
    const [entry] = call.auth
    const unsigned = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: (entry as xdr.SorobanAuthorizationEntry).rootInvocation,
    })
    await expect(submitSponsored(call.func, [unsigned], payer)).rejects.toThrow('signed by')
    await expect(submitSponsored(call.func, call.auth, signer)).rejects.toThrow('signed by')
    expect(chain.sent).toBe(0)
  })

  it('passes on every other refusal as it is', async () => {
    const call = signedCall(7n)
    chain.ledger = [inLedger(call)]
    chain.refusal = 'HostError: Error(Contract, #10)'
    await expect(submitSponsored(call.func, call.auth, payer)).rejects.toThrow('#10')
  })
})
