import { describe, expect, it } from 'vitest'
import { fromBase58, parseSolanaBurn } from '../src/cctp-solana.js'

/** A real burn on Solana devnet: 1 USDC to a Stellar account, 22 Dec 2026, transaction 26vqLRad…. */
const REAL =
  '9xkCp9KFikFTcykRDUCph7hdmVqN7V9p44pB576hvgGbyb1rNaPNXf9LDJxvULanJRnsXJTdYAgqW2JrXdNTF6diqHMcJnY3FM7KindNgr8WfXbLpLMu3Bjqrnc63SpmZP5vCvoXFSYGXky3mkVrzKo1R4SDm8NAZiJ1iaxq379sXNBsM8aa9HfqcTMtxnQSScpDLg9L9ZZ5XnxzqJDxFENVN9aQTgx39Rhe7gA6L3Dx3iC1cYjXoMVityG9iKA9H'

describe('Solana burns to Stellar', () => {
  it('reads the amount, fee cap and Stellar account from a real instruction', () => {
    expect(parseSolanaBurn(fromBase58(REAL))).toEqual({
      amount6: 1_000_000n,
      maxFee6: 0n,
      forwardTo: 'GCQ3EFKKMOVPXPXIOSJY6FGSZEFFRDRSMGXEKWLF2Y7FO6X72XW2LXJD',
    })
  })

  it('ignores burns to another chain, past the forwarder, or naming no valid account', () => {
    const other = (change: (b: Buffer) => void) => {
      const b = Buffer.from(fromBase58(REAL))
      change(b)
      return parseSolanaBurn(b)
    }
    expect(other((b) => b.writeUInt32LE(6, 16))).toBeNull()
    expect(other((b) => b.fill(0, 20, 52))).toBeNull()
    expect(other((b) => b.fill(0, 52, 84))).toBeNull()
    expect(other((b) => b.write('X', 140))).toBeNull()
    expect(other((b) => b.fill(0, 0, 8))).toBeNull()
    expect(parseSolanaBurn(fromBase58(REAL).subarray(0, 60))).toBeNull()
  })

  it('keeps leading zeros in base58', () => {
    expect(fromBase58('11z').toString('hex')).toBe('000039')
    expect(() => fromBase58('0')).toThrow()
  })
})
