import { type rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { contracts, server } from '@swipe/chain'
import type { PaymentEvent } from './settle.js'

const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXdr('base64')

/** The two event streams that can pay an invoice. */
function filters(): rpc.Api.EventFilter[] {
  return [
    // Swipe checkout: the registry's receipt, topics (invoice_paid, merchant, id).
    {
      type: 'contract',
      contractIds: [contracts.invoiceRegistry],
      topics: [[sym('invoice_paid'), '*', '*']],
    },
    // Any wallet: the token's own transfer event, topics (transfer, from, to, asset...).
    {
      type: 'contract',
      contractIds: [contracts.usdc, contracts.eurc],
      topics: [[sym('transfer'), '*', '*', '**']],
    },
  ]
}

/** Turn one RPC event into a payment, or null if it isn't one that could pay an invoice. */
export function toPayment(e: rpc.Api.EventResponse): PaymentEvent | null {
  const topics = e.topic.map((t) => scValToNative(t))
  const value = scValToNative(e.value) as unknown
  const base = {
    eventId: e.id,
    txHash: e.txHash,
    ledger: e.ledger,
    closedAt: Date.parse(e.ledgerClosedAt),
  }
  const contractId = e.contractId?.toString() ?? ''

  if (topics[0] === 'invoice_paid' && contractId === contracts.invoiceRegistry) {
    const data = value as { payer: string; token: string; amount: bigint }
    return {
      ...base,
      kind: 'registry',
      token: data.token,
      from: data.payer,
      to: String(topics[1]),
      invoiceId: BigInt(topics[2] as bigint),
      amount: BigInt(data.amount),
    }
  }

  if (topics[0] === 'transfer') {
    // A plain transfer carries an invoice id only when it was sent to a muxed address:
    // then the data is { amount, to_muxed_id }. A bare amount has no invoice to match.
    if (typeof value !== 'object' || value === null || !('to_muxed_id' in value)) return null
    const data = value as { amount: unknown; to_muxed_id: unknown }
    // A classic payment with a text or hash memo reports that memo as to_muxed_id (a string or
    // bytes). Only a numeric id can be an invoice id; anything else isn't for an invoice.
    if (typeof data.to_muxed_id !== 'bigint' || typeof data.amount !== 'bigint') return null
    return {
      ...base,
      kind: 'transfer',
      token: contractId,
      from: String(topics[1]),
      to: String(topics[2]),
      invoiceId: BigInt(data.to_muxed_id),
      amount: BigInt(data.amount),
    }
  }
  return null
}

export interface EventPage {
  payments: PaymentEvent[]
  cursor: string
  latestLedger: number
  oldestLedger: number
}

/**
 * Read the next page of events after `cursor` (or from `startLedger`). Stellar ledgers are final
 * once closed (no reorgs), and RPC only serves events from closed ledgers.
 */
export async function readEvents(
  from: { cursor: string } | { startLedger: number },
): Promise<EventPage> {
  const res = await server().getEvents({
    filters: filters(),
    limit: 200,
    ...('cursor' in from ? { cursor: from.cursor } : { startLedger: from.startLedger }),
  })
  const payments: PaymentEvent[] = []
  for (const e of res.events) {
    // One event we can't read must never stall the watcher: log it and move on.
    try {
      const p = toPayment(e)
      if (p) payments.push(p)
    } catch (err) {
      console.warn(`watcher: skipped unreadable event ${e.id}: ${(err as Error).message}`)
    }
  }
  return {
    payments,
    cursor: res.cursor,
    latestLedger: res.latestLedger,
    oldestLedger: res.oldestLedger,
  }
}

export const latestLedger = async () => (await server().getLatestLedger()).sequence
