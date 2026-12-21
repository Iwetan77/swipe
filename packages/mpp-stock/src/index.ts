/**
 * Pay a URL with the stock MPP client for Stellar (@stellar/mpp 0.7.1, unmodified), from a plain
 * Stellar account. Swipe's gate uses it to show that any MPP wallet can pay a Swipe merchant, not
 * only Swipe's own client. It runs on Stellar SDK 16: the 15.x it names as a peer can no longer
 * read the network's ledger headers, and 17 changed the XDR interface it calls.
 */
import { Mppx, stellar } from '@stellar/mpp/charge/client'
import { Keypair } from '@stellar/stellar-sdk'
import { Receipt } from 'mppx'

export async function payWithStockClient(o: {
  url: string
  secret: string
  rpcUrl?: string
}): Promise<{ status: number; body: string; reference: string | null }> {
  const mppx = Mppx.create({
    polyfill: false,
    methods: [
      stellar.charge({
        keypair: Keypair.fromSecret(o.secret),
        ...(o.rpcUrl ? { rpcUrl: o.rpcUrl } : {}),
      }),
    ],
  })
  const res = await mppx.fetch(o.url)
  let reference: string | null = null
  try {
    reference = Receipt.fromResponse(res).reference
  } catch {}
  return { status: res.status, body: await res.text(), reference }
}
