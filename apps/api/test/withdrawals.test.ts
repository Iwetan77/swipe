import { Address, Keypair, StrKey, xdr } from '@stellar/stellar-sdk'
import {
  ChainRejected,
  contracts,
  parsePayTo,
  sendArgs,
  smartAccounts,
  Unconfirmed,
} from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { sandboxOffRamp } from '../src/offramp/sandbox.js'
import { coinFor } from '../src/routes/withdrawals.js'
import type { TopupProvider } from '../src/topup/provider.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const INTO = Keypair.random().publicKey()
const BTC = {
  id: 'btc',
  symbol: 'BTC',
  chain: 'Bitcoin',
  network: 'btc',
  logo: 'bitcoin',
  decimals: 8,
  price: 50_000,
}
const ODD = { ...BTC, id: 'odd', symbol: 'ODD', chain: 'Oddchain', network: 'odd' }
const BTC_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const bank = { method: 'bank', amount: '20', bank_code: '044', account_number: '0123456789' }
const crypto = { method: 'crypto', amount: '20', coin: 'btc', address: BTC_ADDRESS }

/** The transfer as the owner signs it. */
function signed(to: string, amount: bigint, from = ACCOUNT) {
  const call = new xdr.InvokeContractArgs({
    contractAddress: new Address(contracts.usdc).toScAddress(),
    functionName: 'transfer',
    args: sendArgs({ from, to, amount }),
  })
  return {
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(call).toXdr('base64'),
    auth: [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
          subInvocations: [],
        }),
      }).toXdr('base64'),
    ],
  }
}

function setup(over: Partial<ChainPort> = {}, on = true) {
  let time = 1_800_000_000_000
  const now = () => time
  const { chain, calls } = fakeChain({
    contractWasm: async (id) => (id === ACCOUNT ? smartAccounts.accountWasmHash : null),
    ...over,
  })
  const coins = { coins: async () => [BTC, ODD] } as unknown as TopupProvider
  const app = createApp({
    ...testDeps(chain, now),
    withdraw: on ? { coins, bank: sandboxOffRamp(now), into: INTO } : null,
  })
  const req = async (path: string, body?: unknown) => {
    const res = await app.request(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    // biome-ignore lint/suspicious/noExplicitAny: whatever the API answers
    const json = (await res.json()) as any
    return { status: res.status, json, code: json.error?.code as string | undefined }
  }
  const open = (body: object) => req('/v1/withdrawals', { account: ACCOUNT, ...body })
  return {
    req,
    open,
    wait: (ms: number) => {
      time += ms
    },
    submits: () => calls.filter((c) => c.fn === 'submitSponsored').length,
  }
}
const $20 = 200_000_000n

describe('opening a withdrawal', () => {
  it('says what arrives, and pays into Swipe’s account with its own number', async () => {
    const s = setup()
    const b = (await s.open(bank)).json
    expect(b).toMatchObject({ status: 'waiting', preview: true, amount: '20' })
    expect(b.bank).toEqual({
      name: 'Access Bank',
      account_number: '••••••6789',
      account_name: 'EXAMPLE NAME 6789',
    })
    expect(b.ngn).toBe('30900.00')
    const c = (await s.open(crypto)).json
    expect(c).toMatchObject({ gets: '0.0004', address: BTC_ADDRESS })
    expect(parsePayTo(b.pay_to).account).toBe(INTO)
    expect(c.pay_to).not.toBe(b.pay_to)
  })

  it('refuses an address of another network, secret words, and networks it can’t check', async () => {
    const s = setup()
    const at = async (address: string, coin = 'btc') =>
      (await s.open({ ...crypto, address, coin })).code
    expect(await at('0x52908400098527886E0F7030069857D2E4169EE7')).toBe('bad_address')
    expect(await at('one two three four five six seven eight nine ten eleven twelve')).toBe(
      'secret_phrase',
    )
    expect(await at(BTC_ADDRESS, 'odd')).toBe('no_such_coin')
    const options = (await s.req('/v1/withdrawals/options')).json as unknown as { coins: object[] }
    expect(options.coins).toHaveLength(1)
  })

  it('refuses amounts outside its limits, and accounts that are not Swipe’s', async () => {
    const s = setup()
    expect((await s.open({ ...bank, amount: '0.5' })).code).toBe('amount_out_of_range')
    expect((await s.open({ ...bank, amount: '10001' })).code).toBe('amount_out_of_range')
    const other = StrKey.encodeContract(Buffer.alloc(32, 9))
    expect((await s.open({ ...bank, account: other })).code).toBe('not_a_swipe_account')
  })

  it('is off where it isn’t set up', async () => {
    const s = setup({}, false)
    expect((await s.open(bank)).status).toBe(503)
    expect((await s.req('/v1/withdrawals/options')).json).toMatchObject({ available: false })
  })
})

describe('sending it', () => {
  it('sends exactly what was opened, once, and follows it', async () => {
    const s = setup()
    const w = (await s.open(bank)).json
    const submit = (b: object) => s.req(`/v1/withdrawals/${w.id}/submit`, b)
    expect((await submit(signed(w.pay_to, $20 + 1n))).code).toBe('mismatch')
    expect((await submit(signed(INTO, $20))).code).toBe('mismatch')
    expect(s.submits()).toBe(0)
    const both = await Promise.all([submit(signed(w.pay_to, $20)), submit(signed(w.pay_to, $20))])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(s.submits()).toBe(1)
    expect((await s.req(`/v1/withdrawals/${w.id}`)).json).toMatchObject({
      status: 'sent',
      tx: 'h-pay',
    })
    s.wait(15_000)
    expect((await s.req(`/v1/withdrawals/${w.id}`)).json).toMatchObject({
      status: 'done',
      preview: true,
    })
  })

  it('closes after a while', async () => {
    const s = setup()
    const w = (await s.open(bank)).json
    s.wait(11 * 60_000)
    expect((await s.req(`/v1/withdrawals/${w.id}/submit`, signed(w.pay_to, $20))).code).toBe(
      'expired',
    )
    expect(s.submits()).toBe(0)
  })

  it('says it failed only when the chain does', async () => {
    let state: 'unknown' | 'success' | 'failed' = 'unknown'
    const s = setup({
      submitSponsored: async () => {
        throw new Unconfirmed('h-late')
      },
      txState: async () => state,
    })
    const w = (await s.open(bank)).json
    const sent = await s.req(`/v1/withdrawals/${w.id}/submit`, signed(w.pay_to, $20))
    expect(sent.json).toMatchObject({ status: 'sending', tx: 'h-late' })
    expect((await s.req(`/v1/withdrawals/${w.id}`)).json.status).toBe('sending')
    state = 'success'
    expect((await s.req(`/v1/withdrawals/${w.id}`)).json.status).toBe('sent')

    const no = setup({
      submitSponsored: async () => {
        throw new ChainRejected('balance is not sufficient to spend')
      },
    })
    const v = (await no.open(bank)).json
    expect((await no.req(`/v1/withdrawals/${v.id}/submit`, signed(v.pay_to, $20))).code).toBe(
      'refused',
    )
    expect((await no.req(`/v1/withdrawals/${v.id}`)).json.status).toBe('failed')
  })
})

describe('a send whose answer never came', () => {
  const lost = async (findSend: () => Promise<string | null>) => {
    const s = setup({
      submitSponsored: async () => {
        throw new Error('the network is not answering')
      },
      findSend,
    })
    const w = (await s.open(bank)).json
    await s.req(`/v1/withdrawals/${w.id}/submit`, signed(w.pay_to, $20))
    return { ...s, status: async () => (await s.req(`/v1/withdrawals/${w.id}`)).json.status }
  }

  it('is found on the chain', async () => {
    const s = await lost(async () => 'h-found')
    expect(await s.status()).toBe('sending')
    s.wait(2 * 60_000)
    expect(await s.status()).toBe('sent')
  })

  it('is called failed only once it can no longer land', async () => {
    const s = await lost(async () => null)
    s.wait(5 * 60_000)
    expect(await s.status()).toBe('sending')
    s.wait(6 * 60_000)
    expect(await s.status()).toBe('failed')
    const blind = await lost(async () => {
      throw new Error('too long ago to look up')
    })
    blind.wait(60 * 60_000)
    expect(await blind.status()).toBe('sending')
  })
})

describe('what dollars come to in a coin', () => {
  it('rounds down', () => {
    expect(coinFor(10, { price: 3, decimals: 18 })).toBe('3.33333')
    expect(coinFor(10, { price: 1, decimals: 6 })).toBe('10')
  })
})
