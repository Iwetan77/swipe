import { Address, Keypair, nativeToScVal, Operation, xdr } from '@stellar/stellar-sdk'
import { contracts, smartAccounts } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { config } from '../src/config.js'
import { kv } from '../src/db/index.js'
import { classifyRelay } from '../src/relay.js'
import { relayTargets } from '../src/routes/relay.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const WASM = smartAccounts.accountWasmHash
const T = relayTargets()
const STRANGER = Keypair.random().publicKey()
const OTHER = 'CBGWHKVB6TCN6GQPGTGRRD6HYA5SADOEE2X2CWHQFMJHLEAMNZHR4NJC'

function deploy(wasmHex: string) {
  const op = Operation.createCustomContract({
    address: Address.fromString(Keypair.random().publicKey()),
    wasmHash: Buffer.from(wasmHex, 'hex'),
    salt: Buffer.alloc(32, 1),
    constructorArgs: [],
  }) as unknown as { body: xdr.OperationBody }
  return opFunc(op)
}

function invoke(contract: string, fn: string, args = [nativeToScVal(1, { type: 'u32' })]) {
  const op = Operation.invokeContractFunction({
    contract,
    function: fn,
    args,
  }) as unknown as { body: xdr.OperationBody }
  return opFunc(op)
}

function opFunc(op: unknown): xdr.HostFunction {
  // Operation builders return an xdr.Operation; its body carries the host function.
  const body = (op as xdr.Operation).body
  if (body.type !== 'invokeHostFunction') throw new Error('not a host function operation')
  return body.invokeHostFunctionOp.hostFunction
}

/** An auth entry signed (in shape) by `address` for `func`. */
function authBy(address: string, func: xdr.HostFunction) {
  if (func.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call')
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(address).toScAddress(),
        nonce: xdr.Int64.fromString('1'),
        signatureExpirationLedger: 1,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        func.invokeContract,
      ),
      subInvocations: [],
    }),
  })
}

describe('relay classification', () => {
  it('sponsors deploying a Swipe passkey account', () => {
    expect(classifyRelay(deploy(WASM), [], T)).toEqual({ kind: 'deploy_account' })
  })

  it('refuses deploying any other contract', () => {
    expect(() => classifyRelay(deploy('ab'.repeat(32)), [], T)).toThrow(/not a Swipe account/)
  })

  it('sponsors an account adding a rule to itself', () => {
    const f = invoke(ACCOUNT, 'add_context_rule')
    expect(classifyRelay(f, [authBy(ACCOUNT, f)], T)).toEqual({
      kind: 'account_admin',
      account: ACCOUNT,
      fn: 'add_context_rule',
    })
  })

  it('refuses other functions, such as moving money', () => {
    const f = invoke(ACCOUNT, 'transfer')
    expect(() => classifyRelay(f, [authBy(ACCOUNT, f)], T)).toThrow(/function transfer/)
  })

  it('refuses an admin call authorized by someone other than the account', () => {
    const f = invoke(ACCOUNT, 'add_context_rule')
    expect(() => classifyRelay(f, [authBy(OTHER, f)], T)).toThrow(
      /only the account itself may authorize/,
    )
    expect(() => classifyRelay(f, [], T)).toThrow(/only the account itself may authorize/)
  })
})

describe('relay classification: keys', () => {
  const addr = (a: string) => Address.fromString(a).toScVal()
  const amount = nativeToScVal(1_000_000n, { type: 'i128' })

  it('sponsors the owner freezing a key on the spend policy', () => {
    const f = invoke(contracts.spendPolicy, 'freeze', [
      addr(ACCOUNT),
      nativeToScVal(1, { type: 'u32' }),
    ])
    expect(classifyRelay(f, [authBy(ACCOUNT, f)], T)).toEqual({
      kind: 'key_owner',
      account: ACCOUNT,
      fn: 'freeze',
    })
  })

  it('sponsors the owner paying a batch from the account', () => {
    const f = invoke(contracts.payoutBatch, 'pay', [
      addr(ACCOUNT),
      nativeToScVal(1n, { type: 'u64' }),
    ])
    expect(classifyRelay(f, [authBy(ACCOUNT, f)], T)).toEqual({ kind: 'payout', account: ACCOUNT })
  })

  it('refuses a batch payout signed by anyone but the paying account', () => {
    const f = invoke(contracts.payoutBatch, 'pay', [
      addr(ACCOUNT),
      nativeToScVal(1n, { type: 'u64' }),
    ])
    expect(() => classifyRelay(f, [authBy(OTHER, f)], T)).toThrow(/only the account itself/)
    const g = invoke(contracts.payoutBatch, 'get', [
      addr(ACCOUNT),
      nativeToScVal(1n, { type: 'u64' }),
    ])
    expect(() => classifyRelay(g, [authBy(ACCOUNT, g)], T)).toThrow(/function get/)
  })

  it('refuses spend policy calls only the account itself makes', () => {
    const f = invoke(contracts.spendPolicy, 'enforce', [addr(ACCOUNT)])
    expect(() => classifyRelay(f, [authBy(ACCOUNT, f)], T)).toThrow(/function enforce/)
  })

  it('refuses an owner action signed by another account', () => {
    const f = invoke(contracts.spendPolicy, 'unfreeze', [
      addr(ACCOUNT),
      nativeToScVal(1, { type: 'u32' }),
    ])
    expect(() => classifyRelay(f, [authBy(OTHER, f)], T)).toThrow(/only the account itself/)
  })

  it('sponsors a key paying USDC out of the account', () => {
    const f = invoke(contracts.usdc, 'transfer', [addr(ACCOUNT), addr(STRANGER), amount])
    expect(classifyRelay(f, [authBy(ACCOUNT, f)], T)).toEqual({
      kind: 'key_payment',
      account: ACCOUNT,
      token: contracts.usdc,
    })
  })

  it('refuses other token functions and other tokens', () => {
    const approve = invoke(contracts.usdc, 'approve', [addr(ACCOUNT), addr(STRANGER), amount])
    expect(() => classifyRelay(approve, [authBy(ACCOUNT, approve)], T)).toThrow(/function approve/)
    const xlm = invoke(contracts.xlm, 'transfer', [addr(ACCOUNT), addr(STRANGER), amount])
    expect(() => classifyRelay(xlm, [authBy(ACCOUNT, xlm)], T)).toThrow(/function transfer/)
  })

  it('refuses a transfer signed by someone other than the sender', () => {
    const f = invoke(contracts.usdc, 'transfer', [addr(ACCOUNT), addr(STRANGER), amount])
    expect(() => classifyRelay(f, [authBy(OTHER, f)], T)).toThrow(/only the account itself/)
  })
})

describe('relay and faucet routes', () => {
  const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  it('submits a sponsored account deploy', async () => {
    const { chain, calls } = fakeChain()
    const app = createApp(testDeps(chain))
    const res = await post(app, '/v1/relay', { func: deploy(WASM).toXDR('base64'), auth: [] })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ hash: 'h-pay', kind: 'deploy_account' })
    expect(calls.filter((c) => c.fn === 'submitSponsored')).toHaveLength(1)
  })

  it('refuses admin calls on contracts that are not Swipe accounts', async () => {
    const { chain, calls } = fakeChain({ contractWasm: async () => 'sac' })
    const app = createApp(testDeps(chain))
    const f = invoke(ACCOUNT, 'add_context_rule')
    const res = await post(app, '/v1/relay', {
      func: f.toXDR('base64'),
      auth: [authBy(ACCOUNT, f).toXDR('base64')],
    })
    expect(res.status).toBe(400)
    expect(calls.filter((c) => c.fn === 'submitSponsored')).toHaveLength(0)
  })

  it('gives test dollars once per Swipe account', async () => {
    const { chain, calls } = fakeChain({ contractWasm: async () => WASM })
    const app = createApp(testDeps(chain))
    expect((await post(app, '/v1/faucet', { account: ACCOUNT })).status).toBe(200)
    expect((await post(app, '/v1/faucet', { account: ACCOUNT })).status).toBe(409)
    expect(calls.filter((c) => c.fn === 'sendTestDollars')).toHaveLength(1)
  })

  it('stops giving test dollars once the day’s share is gone', async () => {
    const { chain, calls } = fakeChain({ contractWasm: async () => WASM })
    const deps = testDeps(chain)
    const app = createApp(deps)
    const day = `faucet.day:${new Date(deps.now()).toISOString().slice(0, 10)}`
    await deps.db.insert(kv).values({ key: day, value: String(config.faucetPerDay - 1) })
    expect((await post(app, '/v1/faucet', { account: ACCOUNT })).status).toBe(200)
    expect((await post(app, '/v1/faucet', { account: OTHER })).status).toBe(429)
    expect(calls.filter((c) => c.fn === 'sendTestDollars')).toHaveLength(1)
  })

  it('refuses test dollars for accounts Swipe did not create', async () => {
    const { chain } = fakeChain({ contractWasm: async () => null })
    const app = createApp(testDeps(chain))
    expect((await post(app, '/v1/faucet', { account: ACCOUNT })).status).toBe(400)
  })
})
