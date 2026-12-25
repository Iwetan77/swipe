import { Address, Keypair, StrKey, xdr } from '@stellar/stellar-sdk'
import { contracts, isSend, payToAddress, sendArgs, smartAccounts } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const SHOP = StrKey.encodeContract(Buffer.alloc(32, 7))
const NOBODY = StrKey.encodeContract(Buffer.alloc(32, 9))
const WALLET = Keypair.random().publicKey()

async function setup(over: Partial<ChainPort> = {}) {
  const { chain, calls } = fakeChain({
    contractWasm: async (id) =>
      id === ACCOUNT || id === SHOP ? smartAccounts.accountWasmHash : null,
    ...over,
  })
  const app = createApp(testDeps(chain))
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  await post('/v1/businesses', { name: 'Not Ada', account: SHOP })
  const reg = await post('/v1/businesses', { name: 'Ada’s Bakery', account: SHOP })
  const { api_key } = (await reg.json()) as { api_key: string }
  await post('/v1/business/activate', { rule_id: 1 }, { authorization: `Bearer ${api_key}` })
  await post('/v1/businesses', { name: 'Not Ada either', account: SHOP })
  const send = async (to: string, amount = '5') => {
    const res = await post('/v1/sends/prepare', { account: ACCOUNT, to, amount })
    return { status: res.status, body: (await res.json()) as Record<string, never> }
  }
  const code = async (to: string, amount?: string) =>
    ((await send(to, amount)).body as { error?: { code: string } }).error?.code
  return { app, send, code, prepared: () => calls.filter((c) => c.fn === 'prepareSend') }
}

describe('who an address belongs to', () => {
  it('names a shop, and knows a Stellar wallet', async () => {
    const s = await setup()
    const at = async (a: string) => (await s.app.request(`/v1/recipients/${a}`)).json()
    expect(await at(SHOP)).toEqual({ account: SHOP, kind: 'swipe', name: 'Ada’s Bakery' })
    expect(await at(ACCOUNT)).toMatchObject({ kind: 'swipe', name: null })
    expect(await at(WALLET)).toEqual({ account: WALLET, kind: 'stellar', name: null })
    expect(await at(payToAddress(SHOP, 42n))).toMatchObject({ account: SHOP })
  })
})

describe('sending', () => {
  it('builds the transfer for the owner to sign', async () => {
    const s = await setup()
    const { status, body } = await s.send(SHOP, '5.25')
    expect(status).toBe(200)
    expect(body).toMatchObject({ amount: '5.25', func: 'CCCC', recipient: { account: SHOP } })
    expect(s.prepared()[0]?.args[0]).toEqual({ from: ACCOUNT, to: SHOP, amount: 52_500_000n })
  })

  it('refuses every address where the money would be lost, before anything is built', async () => {
    const s = await setup()
    expect(await s.code(NOBODY)).toBe('not_a_wallet')
    expect(await s.code(contracts.usdc)).toBe('not_a_wallet')
    expect(await s.code('hello')).toBe('bad_address')
    expect(await s.code(Keypair.random().secret())).toBe('secret_key')
    expect(await s.code(ACCOUNT)).toBe('same_account')
    expect(await s.code(payToAddress(ACCOUNT, 1n))).toBe('same_account')
    const G = { exists: true, takesUsdc: true, needsMemo: false }
    const at = async (r: Partial<typeof G>, to = WALLET) =>
      (await setup({ classicRecipient: async () => ({ ...G, ...r }) })).code(to)
    expect(await at({ exists: false })).toBe('no_account')
    expect(await at({ takesUsdc: false })).toBe('no_usdc')
    expect(await at({ needsMemo: true })).toBe('needs_memo')
    // The exchange's own M... address already says whose money it is.
    expect(await at({ needsMemo: true }, payToAddress(WALLET, 8n))).toBeUndefined()
    expect(s.prepared()).toHaveLength(0)
  })

  it('refuses amounts that are not amounts', async () => {
    const s = await setup()
    for (const a of ['0', '-1', 'ten', '1.12345678']) expect(await s.code(SHOP, a)).toBeDefined()
    expect(s.prepared()).toHaveLength(0)
  })
})

describe('the check before a passkey signs', () => {
  const terms = { from: ACCOUNT, to: SHOP, amount: 50_000_000n }
  const call = (t: typeof terms, contract = contracts.usdc, fn = 'transfer') =>
    new xdr.InvokeContractArgs({
      contractAddress: new Address(contract).toScAddress(),
      functionName: fn,
      args: sendArgs(t),
    })
  const func = (c: xdr.InvokeContractArgs) => xdr.HostFunction.hostFunctionTypeInvokeContract(c)
  const invocation = (c: xdr.InvokeContractArgs, sub: xdr.SorobanAuthorizedInvocation[] = []) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(c),
      subInvocations: sub,
    })
  const auth = (i: xdr.SorobanAuthorizedInvocation) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: i,
    })
  const ok = call(terms)

  it('accepts exactly the send that was asked for', () => {
    expect(isSend(func(ok), [auth(invocation(ok))], terms)).toBe(true)
  })

  it('refuses another person, amount, token, function, or anything riding along', () => {
    const other = call({ ...terms, to: NOBODY })
    const more = call({ ...terms, amount: 50_000_001n })
    expect(isSend(func(other), [auth(invocation(other))], terms)).toBe(false)
    expect(isSend(func(more), [auth(invocation(more))], terms)).toBe(false)
    // The call looks right, but what gets signed is something else.
    expect(isSend(func(ok), [auth(invocation(other))], terms)).toBe(false)
    const eurc = call(terms, contracts.eurc)
    expect(isSend(func(eurc), [auth(invocation(eurc))], terms)).toBe(false)
    const burn = call(terms, contracts.usdc, 'approve')
    expect(isSend(func(burn), [auth(invocation(burn))], terms)).toBe(false)
    expect(isSend(func(ok), [auth(invocation(ok, [invocation(other)]))], terms)).toBe(false)
    expect(isSend(func(ok), [auth(invocation(ok)), auth(invocation(other))], terms)).toBe(false)
    expect(isSend(func(ok), [], terms)).toBe(false)
  })
})
