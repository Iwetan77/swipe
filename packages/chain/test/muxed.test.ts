import { describe, expect, it } from 'vitest'
import { parsePayTo, payToAddress } from '../src/muxed.js'

const C = 'CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ'
const G = 'GCJTD7XMFSVHGCSKVQZRX2Y2DAAGEVVP5WGWCJ3BLILKEY64T6LMNDX3'

describe('payToAddress', () => {
  it('puts the invoice id inside a contract account address (W...)', () => {
    const w = payToAddress(C, 4242424242n)
    expect(w.startsWith('W')).toBe(true)
    expect(parsePayTo(w)).toEqual({ account: C, invoiceId: 4242424242n })
  })

  it('uses an M... address for a classic account', () => {
    const m = payToAddress(G, 2n ** 64n - 1n)
    expect(m.startsWith('M')).toBe(true)
    expect(parsePayTo(m)).toEqual({ account: G, invoiceId: 2n ** 64n - 1n })
  })

  it('gives different invoices different addresses', () => {
    expect(payToAddress(C, 1n)).not.toBe(payToAddress(C, 2n))
  })

  it('rejects ids that do not fit in 64 bits', () => {
    expect(() => payToAddress(C, 2n ** 64n)).toThrow(RangeError)
  })
})
