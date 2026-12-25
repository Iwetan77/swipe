import {
  CCTP_SOURCES,
  type CctpSource,
  parseCctpMessage,
  STELLAR_DOMAIN,
  toStellarUnits,
  viaForwarder,
} from '@swipe/chain'
import { desc, eq, inArray } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { isUniqueViolation } from '../db/index.js'
import { businesses, cctpClaims } from '../db/schema.js'
import { newId } from '../ids.js'
import { placeOn } from './place.js'

/*
 * Money in from other chains, with nobody lifting a finger. Swipe follows Circle's Token
 * Messenger on Base, Ethereum, Arc and Solana for USDC burned to Stellar through Circle's forwarder. When a
 * burn names a Swipe business's account, Swipe waits for Circle's attestation and submits the
 * mint on Stellar (fee sponsored). The forwarder pays the account in the same transaction. If
 * someone else submitted it first (anyone may), Swipe sees the message is used and records the
 * arrival all the same.
 */

type Row = typeof cctpClaims.$inferSelect

export function startCctpWatcher(deps: Deps, opts: { intervalMs: number }) {
  let stopped = false

  const sources = Object.keys(CCTP_SOURCES) as CctpSource[]
  const places = new Map(sources.map((s) => [s, placeOn(deps, `cctp.cursor.${s}`)]))

  /** New burns on one source chain that pay a Swipe business: recorded as waiting. */
  async function follow(source: CctpSource) {
    const { lookback, span } = CCTP_SOURCES[source]
    const head = await deps.chain.cctpHead(source)
    const place = places.get(source) as ReturnType<typeof placeOn>
    const readTo = await place.get()
    const from = readTo === null ? head - lookback : Number(readTo) + 1
    if (from > head) return
    const to = Math.min(head, from + span - 1)
    const burns = await deps.chain.cctpBurns(source, from, to)
    if (burns.length) {
      const accounts = [...new Set(burns.map((b) => b.forwardTo))]
      const ours = await deps.db
        .select({ id: businesses.id, account: businesses.account })
        .from(businesses)
        .where(inArray(businesses.account, accounts))
        // A business that proved the account is its own comes before any that only claimed it.
        .orderBy(desc(businesses.invoicingRuleId))
      for (const b of burns) {
        const biz = ours.find((o) => o.account === b.forwardTo)
        if (!biz) continue
        const now = deps.now()
        try {
          await deps.db.insert(cctpClaims).values({
            id: newId('cc'),
            businessId: biz.id,
            sourceDomain: CCTP_SOURCES[source].domain,
            sourceTx: b.txHash,
            status: 'waiting',
            amountUnits: toStellarUnits(b.amount6).toString(),
            feeUnits: null,
            mintTx: null,
            problem: null,
            createdAt: now,
            updatedAt: now,
          })
          console.log(
            `cctp: ${CCTP_SOURCES[source].name} burn ${b.txHash.slice(0, 10)}… for ${biz.id}`,
          )
        } catch (err) {
          if (!isUniqueViolation(err)) throw err
        }
      }
    }
    await place.set(String(to))
  }

  /** Move one waiting arrival forward: Circle's attestation, then the mint on Stellar. */
  async function land(r: Row) {
    const set = async (patch: Partial<Row>) => {
      const next = { ...patch, updatedAt: deps.now() }
      await deps.db.update(cctpClaims).set(next).where(eq(cctpClaims.id, r.id))
      return { ...r, ...next }
    }
    const got = await deps.chain.cctpAttestation(r.sourceDomain, r.sourceTx)
    if (got?.status !== 'complete' || !got.message || !got.attestation) return
    const [biz] = await deps.db.select().from(businesses).where(eq(businesses.id, r.businessId))
    let m: ReturnType<typeof parseCctpMessage>
    try {
      m = parseCctpMessage(got.message)
    } catch {
      await set({ status: 'refused', problem: 'Swipe could not read this transfer.' })
      return
    }
    // The log said so; the attested message must say so too, before Swipe spends a fee.
    if (
      !biz ||
      m.destinationDomain !== STELLAR_DOMAIN ||
      !viaForwarder(m) ||
      m.forwardTo !== biz.account
    ) {
      await set({ status: 'refused', problem: 'This transfer does not pay this account.' })
      return
    }
    const amount = toStellarUnits(m.amount6 - m.feeExecuted6).toString()
    const fee = toStellarUnits(m.feeExecuted6).toString()
    if (await deps.chain.cctpNonceUsed(m.nonce)) {
      await set({ status: 'arrived', amountUnits: amount, feeUnits: fee, problem: null })
    } else {
      try {
        const minted = await deps.chain.cctpMint(got.message, got.attestation)
        await set({
          status: 'arrived',
          amountUnits: amount,
          feeUnits: fee,
          mintTx: minted.hash,
          problem: null,
        })
      } catch (err) {
        // Simulation refuses before any fee is paid; try again next round.
        await set({ problem: String((err as Error).message ?? err).slice(0, 300) })
        return
      }
    }
    const [after] = await deps.db.select().from(cctpClaims).where(eq(cctpClaims.id, r.id))
    console.log(`cctp: ${r.sourceTx.slice(0, 10)}… arrived in ${biz.account.slice(0, 6)}…`)
    if (after) deps.publish(r.businessId, { type: 'cctp.arrived', data: { id: after.id } })
  }

  async function tick() {
    // Side by side, so a slow chain doesn't hold up the others.
    await Promise.all(
      sources.map((source) =>
        follow(source).catch((err: Error) => console.error(`cctp: ${source}: ${err.message}`)),
      ),
    )
    const waiting = await deps.db
      .select()
      .from(cctpClaims)
      .where(eq(cctpClaims.status, 'waiting'))
      .limit(20)
    for (const r of waiting) {
      try {
        await land(r)
      } catch (err) {
        console.error(`cctp: ${r.sourceTx.slice(0, 10)}…: ${(err as Error).message}`)
      }
    }
  }

  /** One round; if a round is already running, wait for that one instead of starting another. */
  let current: Promise<void> | null = null
  function run(): Promise<void> {
    if (stopped) return Promise.resolve()
    current ??= tick()
      .catch((err: Error) => console.error(`cctp: ${err.message}`))
      .finally(() => {
        current = null
      })
    return current
  }

  const timer = setInterval(() => void run(), opts.intervalMs)
  void run()
  return {
    /** For tests: one full round, now. */
    tick: run,
    stop() {
      stopped = true
      clearInterval(timer)
    },
  }
}
