import { StrKey } from '@stellar/stellar-sdk'

/**
 * The address an outside wallet pays to settle one invoice: the business's account with the
 * invoice id inside it. For a contract account (C...) that is a muxed contract address (W...,
 * Protocol 30 / CAP-84); for a classic account (G...), a muxed account (M...). The money lands
 * in the business's account either way; the token's transfer event carries the id
 * (`to_muxed_id`), which is how Swipe matches the payment to the invoice.
 */
export function payToAddress(account: string, invoiceId: bigint): string {
  if (invoiceId < 0n || invoiceId >= 2n ** 64n) throw new RangeError('invoice id must fit in u64')
  const id = Buffer.alloc(8)
  id.writeBigUInt64BE(invoiceId)
  if (StrKey.isValidContract(account))
    return StrKey.encodeMuxedContract(Buffer.concat([StrKey.decodeContract(account), id]))
  if (StrKey.isValidEd25519PublicKey(account))
    return StrKey.encodeMed25519PublicKey(
      Buffer.concat([StrKey.decodeEd25519PublicKey(account), id]),
    )
  throw new Error(`not an account address: ${account}`)
}

/** The reverse: the account and invoice id inside a W... or M... address. */
export function parsePayTo(address: string): { account: string; invoiceId: bigint } {
  if (StrKey.isValidMuxedContract(address)) {
    const raw = Buffer.from(StrKey.decodeMuxedContract(address))
    return {
      account: StrKey.encodeContract(raw.subarray(0, 32)),
      invoiceId: raw.readBigUInt64BE(32),
    }
  }
  if (StrKey.isValidMed25519PublicKey(address)) {
    const raw = Buffer.from(StrKey.decodeMed25519PublicKey(address))
    return {
      account: StrKey.encodeEd25519PublicKey(raw.subarray(0, 32)),
      invoiceId: raw.readBigUInt64BE(32),
    }
  }
  throw new Error(`not a muxed address: ${address}`)
}
