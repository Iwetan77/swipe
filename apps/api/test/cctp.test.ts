import { CCTP_TESTNET, contractBytes32, forwarderHookData } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const OTHER = 'CBGWHKVB6TCN6GQPGTGRRD6HYA5SADOEE2X2CWHQFMJHLEAMNZHR4NJC'
const TX = `0x${'ab'.repeat(32)}`
const u32 = (n: number) => n.toString(16).padStart(8, '0')
const w = (n: bigint | string) =>
  typeof n === 'bigint' ? n.toString(16).padStart(64, '0') : n.replace(/^0x/, '').padStart(64, '0')

/** A burn from Base Sepolia to Stellar paying `to` through the forwarder. */
function burn(
  to: string,
  amount6: bigint,
  fee6: bigint,
  caller = contractBytes32(CCTP_TESTNET.forwarder),
) {
  const f = contractBytes32(CCTP_TESTNET.forwarder)
  return `0x${u32(1)}${u32(6)}${u32(27)}${w(9n)}${w('aa')}${w('bb')}${w(caller)}${u32(1000)}${u32(1000)}${u32(1)}${w('cc')}${w(f)}${w(amount6)}${w('dd')}${w(500n)}${w(fee6)}${w(0n)}${forwarderHookData(to).slice(2)}`
}

async function setup(message: string | null) {
  const { chain, calls } = fakeChain({
    cctpAttestation: async () =>
      message ? { status: 'complete', message, attestation: '0x1234' } : null,
  })
  const app = createApp(testDeps(chain))
  const reg = await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Bakery', account: ACCOUNT }),
  })
  const biz = (await reg.json()) as { api_key: string }
  const headers = { authorization: `Bearer ${biz.api_key}`, 'content-type': 'application/json' }
  const call = (path: string, body?: unknown) =>
    app.request(
      path,
      body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) },
    )
  return { call, calls }
}

type Claim = {
  status: string
  amount: string | null
  fee: string | null
  mint_tx: string | null
  problem: string | null
}

describe('money in over CCTP', () => {
  it('tells a payer exactly what to burn with: forwarder, domain 27, hook naming this account', async () => {
    const { call } = await setup(null)
    const info = (await (await call('/v1/cctp')).json()) as Record<string, unknown>
    expect(info).toMatchObject({
      destination_domain: 27,
      recipient: ACCOUNT,
      mint_recipient: contractBytes32(CCTP_TESTNET.forwarder),
      destination_caller: contractBytes32(CCTP_TESTNET.forwarder),
      hook_data: forwarderHookData(ACCOUNT),
    })
  })

  it('waits for Circle, then mints what arrived after the fee', async () => {
    const waiting = await setup(null)
    const w1 = (await (
      await waiting.call('/v1/cctp/claims', { source: 'baseSepolia', tx_hash: TX })
    ).json()) as Claim
    expect(w1.status).toBe('waiting')

    const { call, calls } = await setup(burn(ACCOUNT, 2_000_000n, 200n))
    const c = (await (
      await call('/v1/cctp/claims', { source: 'baseSepolia', tx_hash: TX })
    ).json()) as Claim
    expect(c).toMatchObject({
      status: 'minted',
      amount: '1.9998',
      fee: '0.0002',
      mint_tx: 'h-mint',
    })
    expect(calls.filter((x) => x.fn === 'cctpMint')).toHaveLength(1)
    // Claiming again changes nothing and mints nothing more.
    await call('/v1/cctp/claims', { source: 'baseSepolia', tx_hash: TX })
    expect(calls.filter((x) => x.fn === 'cctpMint')).toHaveLength(1)
  })

  it("refuses a burn for someone else's account without spending a fee", async () => {
    const { call, calls } = await setup(burn(OTHER, 1_000_000n, 0n))
    const c = (await (
      await call('/v1/cctp/claims', { source: 'baseSepolia', tx_hash: TX })
    ).json()) as Claim
    expect(c.status).toBe('refused')
    expect(c.problem).toContain('different Stellar account')
    expect(calls.some((x) => x.fn === 'cctpMint')).toBe(false)
  })

  it("refuses a burn that doesn't go through Circle's forwarder", async () => {
    const { call } = await setup(burn(ACCOUNT, 1_000_000n, 0n, `0x${'00'.repeat(32)}`))
    const c = (await (
      await call('/v1/cctp/claims', { source: 'baseSepolia', tx_hash: TX })
    ).json()) as Claim
    expect(c.status).toBe('refused')
  })
})
