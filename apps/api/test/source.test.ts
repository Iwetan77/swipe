import { nativeToScVal, type rpc, xdr } from '@stellar/stellar-sdk'
import { contracts } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { toPayment } from '../src/watcher/source.js'

const G = 'GCJTD7XMFSVHGCSKVQZRX2Y2DAAGEVVP5WGWCJ3BLILKEY64T6LMNDX3'
const C = 'CD33AFDFUFL42ZDGC3ZEOIM6VJQKMKPJAEFY3DZ3S76YO43VP2H2ECIJ'

function transfer(value: xdr.ScVal): rpc.Api.EventResponse {
  return {
    id: 'e1',
    type: 'contract',
    ledger: 5,
    ledgerClosedAt: '2026-12-19T00:00:00Z',
    contractId: { toString: () => contracts.usdc },
    txHash: 'tx',
    topic: [
      xdr.ScVal.scvSymbol('transfer'),
      nativeToScVal(G, { type: 'address' }),
      nativeToScVal(C, { type: 'address' }),
      nativeToScVal('USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'),
    ],
    value,
  } as unknown as rpc.Api.EventResponse
}

const map = (amount: xdr.ScVal, id: xdr.ScVal) =>
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('amount'), val: amount }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('to_muxed_id'), val: id }),
  ])

describe('toPayment', () => {
  it('reads a transfer to a muxed address as a payment for that invoice', () => {
    const p = toPayment(
      transfer(map(nativeToScVal(5n, { type: 'i128' }), nativeToScVal(42n, { type: 'u64' }))),
    )
    expect(p).toMatchObject({
      kind: 'transfer',
      to: C,
      from: G,
      invoiceId: 42n,
      amount: 5n,
      token: contracts.usdc,
    })
  })

  it('ignores a plain transfer with no muxed id', () => {
    expect(toPayment(transfer(nativeToScVal(5n, { type: 'i128' })))).toBeNull()
  })

  it('ignores a classic payment whose memo is text, not a number', () => {
    expect(
      toPayment(
        transfer(map(nativeToScVal(5n, { type: 'i128' }), xdr.ScVal.scvString('a182c1e893bf'))),
      ),
    ).toBeNull()
  })
})
