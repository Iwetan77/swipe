import {
  Address,
  type Keypair,
  nativeToScVal,
  Operation,
  rpc,
  StrKey,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk'
import { contracts, network } from './network.js'
import { ChainRejected, invokeAs, server, simulate, sourceAccount } from './submit.js'

/*
 * Batch payouts through Swipe's payout-batch contract: one call, signed once by the business,
 * pays every line. Each line is paid or refused on its own, and the contract says which in a
 * `payout_line` event per line.
 */

/** One person to pay, in the token's base units. `reference` is the line's number in Swipe. */
export interface PayoutLine {
  to: string
  amount: bigint
  reference: bigint
}

/** The most lines one batch may carry (the contract's MAX_LINES). */
export const MAX_PAYOUT_LINES = 60

const lineScVal = (l: PayoutLine) =>
  // A contracttype struct is a map keyed by field name, in alphabetical order.
  xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('amount'),
      val: nativeToScVal(l.amount, { type: 'i128' }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('reference'),
      val: nativeToScVal(l.reference, { type: 'u64' }),
    }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('to'), val: new Address(l.to).toScVal() }),
  ])

/**
 * Build `pay(from, batch, token, lines)` for the business to sign. Returns the call and its
 * unsigned auth entries; the owner signs them with the passkey and the relay submits.
 */
export async function preparePayout(
  account: string,
  batch: bigint,
  token: string,
  lines: PayoutLine[],
  feeSource: string,
): Promise<{
  func: xdr.HostFunction
  auth: xdr.SorobanAuthorizationEntry[]
  latestLedger: number
}> {
  const tx = new TransactionBuilder(await sourceAccount(feeSource), {
    fee: '1000000',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.payoutBatch,
        function: 'pay',
        args: [
          new Address(account).toScVal(),
          nativeToScVal(batch, { type: 'u64' }),
          new Address(token).toScVal(),
          xdr.ScVal.scvVec(lines.map(lineScVal)),
        ],
      }),
    )
    .setTimeout(60)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error, undefined, sim.events)
  const op = tx.operations[0] as Operation.InvokeHostFunction
  return { func: op.func, auth: sim.result?.auth ?? [], latestLedger: sim.latestLedger }
}

/** One line's outcome, as the contract reported it. */
export interface PayoutLineResult {
  index: number
  to: string
  amount: bigint
  reference: bigint
  paid: boolean
}

/**
 * What a payout transaction did, read from its events: one result per line of batch `batch`
 * paid by `account`. Only events from Swipe's payout contract count, so a transaction that
 * merely claims to be a payout reads as none. Returns null while the transaction is unknown,
 * and an empty list if it failed or paid nothing for this batch.
 */
export async function readPayoutResults(
  hash: string,
  account: string,
  batch: bigint,
): Promise<{ ledger: number; lines: PayoutLineResult[] } | null> {
  const tx = await server().getTransaction(hash)
  if (tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return null
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) return { ledger: tx.ledger, lines: [] }
  const lines: PayoutLineResult[] = []
  for (const ev of tx.events.contractEventsXdr.flat()) {
    if (
      !ev.contractId ||
      StrKey.encodeContract(Buffer.from(ev.contractId.toBytes())) !== contracts.payoutBatch
    )
      continue
    if (ev.body.type !== 'v0') continue
    const { topics, data } = ev.body.v0
    const [name, from, id] = topics
    if (topics.length !== 3 || !name || !from || !id) continue
    if (scValToNative(name) !== 'payout_line') continue
    if (Address.fromScVal(from).toString() !== account) continue
    if (BigInt(scValToNative(id)) !== batch) continue
    const d = scValToNative(data) as {
      index: number
      to: string
      amount: bigint
      reference: bigint
      paid: boolean
    }
    lines.push({
      index: Number(d.index),
      to: d.to,
      amount: BigInt(d.amount),
      reference: BigInt(d.reference),
      paid: d.paid === true,
    })
  }
  return { ledger: tx.ledger, lines: lines.sort((a, b) => a.index - b.index) }
}

/** AlreadyRun, from the payout contract: this batch number is spent. */
export const alreadyRun = (err: unknown): boolean =>
  err instanceof ChainRejected && /Error\(Contract, #1\)/.test(err.message)

/** What the contract keeps about a batch that has run: how many lines it paid. Null if it hasn't. */
export async function payoutSummary(
  account: string,
  batch: bigint,
  feeSource: string,
): Promise<{ paid: number; failed: number } | null> {
  const tx = new TransactionBuilder(await sourceAccount(feeSource), {
    fee: '100',
    networkPassphrase: network.passphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: contracts.payoutBatch,
        function: 'get',
        args: [new Address(account).toScVal(), nativeToScVal(batch, { type: 'u64' })],
      }),
    )
    .setTimeout(30)
    .build()
  const sim = await simulate(tx)
  if (rpc.Api.isSimulationError(sim)) throw new ChainRejected(sim.error)
  if (!sim.result) throw new Error('the simulation returned nothing')
  const v = scValToNative(sim.result.retval) as { paid_count: number; failed_count: number } | null
  return v ? { paid: Number(v.paid_count), failed: Number(v.failed_count) } : null
}

/**
 * The transaction that ran a batch, for when its answer was lost on the way back. Null if the
 * batch hasn't run. The network forgets events after about a week.
 */
export async function findPayout(
  account: string,
  batch: bigint,
  since: number,
  feeSource: string,
): Promise<{ hash: string | null } | null> {
  if (!(await payoutSummary(account, batch, feeSource))) return null
  const [latest, health] = await Promise.all([server().getLatestLedger(), server().getHealth()])
  const back = Math.ceil((Date.now() - since) / 4000) + 10
  const startLedger = Math.max(latest.sequence - back, health.oldestLedger + 10)
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [contracts.payoutBatch],
      topics: [
        [
          xdr.ScVal.scvSymbol('payout_line').toXdr('base64'),
          new Address(account).toScVal().toXdr('base64'),
          nativeToScVal(batch, { type: 'u64' }).toXdr('base64'),
        ],
      ],
    },
  ]
  let cursor: string | null = null
  // One answer covers up to ten thousand ledgers, so a week takes about a dozen.
  for (let page = 0; page < 16; page++) {
    const got: rpc.Api.GetEventsResponse = await server().getEvents(
      cursor ? { filters, cursor, limit: 1 } : { filters, startLedger, limit: 1 },
    )
    const [first] = got.events
    if (first) return { hash: first.txHash }
    if (!got.cursor || got.cursor === cursor) break
    cursor = got.cursor
  }
  return { hash: null }
}

export type Credited =
  /** The money is in the account: from this call, or from an earlier one whose answer was lost. */
  | { credited: true; hash: string | null }
  /** The transfer was refused, now or by an earlier call. This batch can never run again. */
  | { credited: false; hash: string | null }

/**
 * Pay one account from a classic account, at most once per `batch`. A plain transfer can't be
 * repeated safely: a crash between sending it and writing it down would pay twice. The payout
 * contract runs each batch number once and keeps whether its line was paid, so a repeat is
 * refused, and the contract says how the first one went.
 */
export async function creditOnce(
  payer: Keypair,
  batch: bigint,
  to: string,
  amount: bigint,
): Promise<Credited> {
  const from = payer.publicKey()
  const paid = async () => {
    const ran = await payoutSummary(from, batch, from)
    // It has run, so a server that doesn't know it yet is behind. "Not paid" would pay again.
    if (!ran) throw new Error(`batch ${batch} has run but its result is not readable yet`)
    return ran.paid > 0
  }
  try {
    const sent = await invokeAs(payer, contracts.payoutBatch, 'pay', [
      new Address(from).toScVal(),
      nativeToScVal(batch, { type: 'u64' }),
      new Address(contracts.usdc).toScVal(),
      xdr.ScVal.scvVec([lineScVal({ to, amount, reference: 0n })]),
    ])
    const line = (await readPayoutResults(sent.hash, from, batch))?.lines[0]
    return { credited: line ? line.paid : await paid(), hash: sent.hash }
  } catch (err) {
    if (alreadyRun(err)) return { credited: await paid(), hash: null }
    throw err
  }
}
