import { Address, Keypair, nativeToScVal, Operation, xdr } from '@stellar/stellar-sdk'
import { smartAccounts } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { classifyRelay } from '../src/relay.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const WASM = smartAccounts.accountWasmHash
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

function invoke(contract: string, fn: string) {
  const op = Operation.invokeContractFunction({
    contract,
    function: fn,
    args: [nativeToScVal(1, { type: 'u32' })],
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
    expect(classifyRelay(deploy(WASM), [], WASM)).toEqual({ kind: 'deploy_account' })
  })

  it('refuses deploying any other contract', () => {
    expect(() => classifyRelay(deploy('ab'.repeat(32)), [], WASM)).toThrow(/not a Swipe account/)
  })

  it('sponsors an account adding a rule to itself', () => {
    const f = invoke(ACCOUNT, 'add_context_rule')
    expect(classifyRelay(f, [authBy(ACCOUNT, f)], WASM)).toEqual({
      kind: 'account_admin',
      account: ACCOUNT,
      fn: 'add_context_rule',
    })
  })

  it('refuses other functions, such as moving money', () => {
    const f = invoke(ACCOUNT, 'transfer')
    expect(() => classifyRelay(f, [authBy(ACCOUNT, f)], WASM)).toThrow(/function transfer/)
  })

  it('refuses an admin call authorized by someone other than the account', () => {
    const f = invoke(ACCOUNT, 'add_context_rule')
    expect(() => classifyRelay(f, [authBy(OTHER, f)], WASM)).toThrow(/only the account itself/)
    expect(() => classifyRelay(f, [], WASM)).toThrow(/only the account itself/)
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

  it('refuses test dollars for accounts Swipe did not create', async () => {
    const { chain } = fakeChain({ contractWasm: async () => null })
    const app = createApp(testDeps(chain))
    expect((await post(app, '/v1/faucet', { account: ACCOUNT })).status).toBe(400)
  })
})
