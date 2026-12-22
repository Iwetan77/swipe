import {
  type BurnSeen,
  CCTP_TESTNET,
  type CctpSource,
  contractBytes32,
  forwarderHookData,
} from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { startCctpWatcher } from '../src/watcher/cctp.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const OTHER = 'CBGWHKVB6TCN6GQPGTGRRD6HYA5SADOEE2X2CWHQFMJHLEAMNZHR4NJC'
const TX = `0x${'ab'.repeat(32)}`
const TX2 = `0x${'cd'.repeat(32)}`
const u32 = (n: number) => n.toString(16).padStart(8, '0')
const w = (n: bigint | string) =>
  typeof n === 'bigint' ? n.toString(16).padStart(64, '0') : n.replace(/^0x/, '').padStart(64, '0')

/** Circle's attested message for a burn from Base Sepolia paying `to` through the forwarder. */
function message(to: string, amount6: bigint, fee6: bigint) {
  const f = contractBytes32(CCTP_TESTNET.forwarder)
  return `0x${u32(1)}${u32(6)}${u32(27)}${w(9n)}${w('aa')}${w('bb')}${w(f)}${u32(1000)}${u32(1000)}${u32(1)}${w('cc')}${w(f)}${w(amount6)}${w('dd')}${w(500n)}${w(fee6)}${w(0n)}${forwarderHookData(to).slice(2)}`
}

const burn = (txHash: string, forwardTo: string): BurnSeen => ({
  txHash,
  block: 990,
  amount6: 2_000_000n,
  maxFee6: 500n,
  forwardTo,
})

/**
 * A business, the API, and the CCTP watcher over a fake chain: Base (or `source`) shows `burns`, and Circle
 * attests with `attested` (or hasn't yet, when null).
 */
async function setup(opts: {
  burns: BurnSeen[]
  attested: string | null
  nonceUsed?: boolean
  source?: CctpSource
}) {
  const { chain, calls } = fakeChain({
    cctpBurns: async (source) => (source === (opts.source ?? 'baseSepolia') ? opts.burns : []),
    cctpAttestation: async () =>
      opts.attested ? { status: 'complete', message: opts.attested, attestation: '0x1234' } : null,
    cctpNonceUsed: async () => opts.nonceUsed ?? false,
  })
  const deps = testDeps(chain)
  const app = createApp(deps)
  const reg = await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Bakery', account: ACCOUNT }),
  })
  const biz = (await reg.json()) as { api_key: string }
  const headers = { authorization: `Bearer ${biz.api_key}` }
  const watcher = startCctpWatcher(deps, { intervalMs: 3_600_000 })
  await watcher.tick()
  const arrivals = async () => {
    await watcher.tick()
    const res = await app.request('/v1/cctp/arrivals', { headers })
    return ((await res.json()) as { data: Arrival[] }).data
  }
  return { app, headers, calls, watcher, arrivals }
}

type Arrival = {
  status: string
  source: string
  amount: string | null
  fee: string | null
  mint_tx: string | null
  source_tx_url: string | null
}

describe('money in from other chains, automatically', () => {
  it('tells a payer’s wallet exactly what to burn with', async () => {
    const { app, headers, watcher } = await setup({ burns: [], attested: null })
    watcher.stop()
    const info = (await (await app.request('/v1/cctp', { headers })).json()) as Record<
      string,
      unknown
    >
    expect(info).toMatchObject({
      destination_domain: 27,
      recipient: ACCOUNT,
      mint_recipient: contractBytes32(CCTP_TESTNET.forwarder),
      destination_caller: contractBytes32(CCTP_TESTNET.forwarder),
      hook_data: forwarderHookData(ACCOUNT),
    })
  })

  it('sees a burn to this business, waits for Circle, then mints it here', async () => {
    const { arrivals, calls, watcher } = await setup({
      burns: [burn(TX, ACCOUNT), burn(TX2, OTHER)],
      attested: message(ACCOUNT, 2_000_000n, 200n),
    })
    const list = await arrivals()
    watcher.stop()
    // Only the burn naming this business's account is Swipe's business.
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      status: 'arrived',
      source: 'baseSepolia',
      amount: '1.9998',
      fee: '0.0002',
      mint_tx: 'h-mint',
    })
    // Later rounds mint nothing more.
    await watcher.tick()
    expect(calls.filter((x) => x.fn === 'cctpMint')).toHaveLength(1)
  })

  it('brings in USDC sent from Solana the same way', async () => {
    const sig =
      '26vqLRadKW7kr1Ww3rVW83ZH2qWg872RvrsXqaRDqTFaorStjgpiEsv1aaTKW6d6Ap9wmoc81uR6g9KkwAh5yxJq'
    const { arrivals, watcher } = await setup({
      source: 'solanaDevnet',
      burns: [burn(sig, ACCOUNT)],
      attested: message(ACCOUNT, 2_000_000n, 0n),
    })
    const list = await arrivals()
    watcher.stop()
    expect(list[0]).toMatchObject({
      status: 'arrived',
      source: 'solanaDevnet',
      amount: '2',
      source_tx_url: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
    })
  })

  it('stays on its way while Circle hasn’t attested', async () => {
    const { arrivals, calls, watcher } = await setup({
      burns: [burn(TX, ACCOUNT)],
      attested: null,
    })
    const list = await arrivals()
    watcher.stop()
    expect(list[0]).toMatchObject({ status: 'waiting', amount: '2' })
    expect(calls.some((x) => x.fn === 'cctpMint')).toBe(false)
  })

  it('records the arrival without minting when someone else already submitted it', async () => {
    const { arrivals, calls, watcher } = await setup({
      burns: [burn(TX, ACCOUNT)],
      attested: message(ACCOUNT, 1_000_000n, 0n),
      nonceUsed: true,
    })
    const list = await arrivals()
    watcher.stop()
    expect(list[0]).toMatchObject({ status: 'arrived', amount: '1', mint_tx: null })
    expect(calls.some((x) => x.fn === 'cctpMint')).toBe(false)
  })

  it('refuses, without spending a fee, when Circle’s message pays someone else', async () => {
    const { arrivals, calls, watcher } = await setup({
      burns: [burn(TX, ACCOUNT)],
      attested: message(OTHER, 1_000_000n, 0n),
    })
    const list = await arrivals()
    watcher.stop()
    expect(list[0]?.status).toBe('refused')
    expect(calls.some((x) => x.fn === 'cctpMint')).toBe(false)
  })
})
