import {
  CCTP_SOURCES,
  type CctpSource,
  parseCctpMessage,
  STELLAR_DOMAIN,
  toStellarUnits,
  viaForwarder,
} from '@swipe/chain'
import { eq, inArray } from 'drizzle-orm'
import type { Deps } from '../context.js'
import { isUniqueViolation } from '../db/index.js'
import { businesses, cctpClaims, kv } from '../db/schema.js'
import { newId } from '../ids.js'

/*
 * Money in from other chains, with nobody lifting a finger. Swipe follows Circle's Token
 * Messenger on Base, Ethereum and Arc for USDC burned to Stellar through Circle's forwarder. When a
 * burn names a Swipe business's account, Swipe waits for Circle's attestation and submits the
 * mint on Stellar (fee sponsored). The forwarder pays the account in the same transaction. If
 * someone else submitted it first (anyone may), Swipe sees the message is used and records the
 * arrival all the same.
 */

/** How far back to look the first time a source is followed. */
const FIRST_LOOK = 300
/** The most blocks to read in one request (public RPCs cap eth_getLogs ranges). */
const SPAN = 2000

type Row = typeof cctpClaims.$inferSelect

export function startCctpWatcher(deps: Deps, opts: { intervalMs: number }) {
  let stopped = false

  const cursorKey = (source: CctpSource) => `cctp.cursor.${source}`
  async function save(key: string, value: string) {
    await deps.db
      .insert(kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: kv.key, set: { value } })
  }

  /** New burns on one source chain that pay a Swipe business: recorded as waiting. */
  async function follow(source: CctpSource) {
    const head = await deps.chain.evmHead(source)
    const [row] = await deps.db
      .select()
      .from(kv)
      .where(eq(kv.key, cursorKey(source)))
    const from = row ? Number(row.value) + 1 : head - FIRST_LOOK
    if (from > head) return
    const to = Math.min(head, from + SPAN - 1)
    const burns = await deps.chain.cctpBurns(source, from, to)
    if (burns.length) {
      const accounts = [...new Set(burns.map((b) => b.forwardTo))]
      const ours = await deps.db
        .select({ id: businesses.id, account: businesses.account })
        .from(businesses)
        .where(inArray(businesses.account, accounts))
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
    await save(cursorKey(source), String(to))
  }

  /** Move one waiting arrival forward: Circle's attestation, then the mint on Stellar. */
  async function land(r: Row) {
    const set = async (patch: Partial<Row>) => {
      const next = { ...patch, updatedAt: deps.now() }
      await deps.db.update(cctpClaims).set(next).where(eq(cctpClaims.id, r.id))
      return { ...r, ...next }
    }
    const got = await deps.chain.cctpAttestation(r.sourceDomain, r.sourceTx)
    if (!got || got.status !== 'complete' || !got.message || !got.attestation) return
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
    for (const source of Object.keys(CCTP_SOURCES) as CctpSource[]) {
      try {
        await follow(source)
      } catch (err) {
        console.error(`cctp: ${source}: ${(err as Error).message}`)
      }
    }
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
