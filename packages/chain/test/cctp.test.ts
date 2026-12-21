import { describe, expect, it } from 'vitest'
import {
  CCTP_TESTNET,
  contractBytes32,
  forwarderHookData,
  parseCctpMessage,
  toStellarUnits,
  viaForwarder,
} from '../src/cctp.js'

const C = 'CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ'

const u32 = (n: number) => n.toString(16).padStart(8, '0')
const w = (n: bigint | string) =>
  typeof n === 'bigint' ? n.toString(16).padStart(64, '0') : n.replace(/^0x/, '').padStart(64, '0')

/** A CCTP V2 burn message from Base Sepolia (6) to Stellar (27), built field by field. */
function message(amount6: bigint, hook: string, caller = contractBytes32(CCTP_TESTNET.forwarder)) {
  const f = contractBytes32(CCTP_TESTNET.forwarder)
  const header =
    u32(1) + u32(6) + u32(27) + w(7n) + w('ab') + w('cd') + w(caller) + u32(1000) + u32(1000)
  const body =
    u32(1) +
    w('036cbd53842c5426634e7929541ec2318f3dcf7e') +
    w(f) +
    w(amount6) +
    w('ef') +
    w(500n) +
    w(120n) +
    w(0n) +
    hook.replace(/^0x/, '')
  return `0x${header}${body}`
}

describe('CCTP into Stellar', () => {
  it('encodes the forwarder hook as Circle describes', () => {
    const hook = forwarderHookData(C)
    const b = Buffer.from(hook.slice(2), 'hex')
    expect(b.subarray(0, 24).every((x) => x === 0)).toBe(true)
    expect(b.readUInt32BE(24)).toBe(0)
    expect(b.readUInt32BE(28)).toBe(56)
    expect(b.subarray(32).toString('utf8')).toBe(C)
    expect(() => forwarderHookData('not-an-address')).toThrow()
  })

  it('turns a contract address into the 32 bytes CCTP wants', () => {
    expect(contractBytes32(CCTP_TESTNET.forwarder)).toMatch(/^0x[0-9a-f]{64}$/)
    expect(() =>
      contractBytes32('GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
    ).toThrow()
  })

  it('reads amount, fee, domains and the forwarded account from a message', () => {
    const m = parseCctpMessage(message(1_000_000n, forwarderHookData(C)))
    expect(m).toMatchObject({
      sourceDomain: 6,
      destinationDomain: 27,
      amount6: 1_000_000n,
      maxFee6: 500n,
      feeExecuted6: 120n,
      forwardTo: C,
    })
    expect(viaForwarder(m)).toBe(true)
    expect(toStellarUnits(m.amount6 - m.feeExecuted6)).toBe(9_998_800n)
  })

  it('spots a message that does not go through the forwarder, or has no hook', () => {
    expect(
      viaForwarder(parseCctpMessage(message(1n, forwarderHookData(C), `0x${'00'.repeat(32)}`))),
    ).toBe(false)
    expect(parseCctpMessage(message(1n, '')).forwardTo).toBeNull()
  })
})
