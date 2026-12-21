import {
  CCTP_SOURCES,
  CCTP_TESTNET,
  ChainRejected,
  contractBytes32,
  forwarderHookData,
  isMainnet,
  parseCctpMessage,
  STELLAR_DOMAIN,
  toStellarUnits,
  viaForwarder,
} from '@swipe/chain'
import { fromBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness } from '../auth.js'
import type { Deps, Env } from '../context.js'
import { cctpClaims, isUniqueViolation } from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'

/*
 * Money in from other chains. A payer burns USDC on Base or Ethereum with Circle's CCTP, naming
 * this business's Stellar account in the hook. Swipe fetches Circle's attestation, checks the
 * message really pays this business through Circle's forwarder, and submits the mint on Stellar
 * (Swipe pays the fee). The USDC lands in the business's account in the same transaction.
 */

const SOURCES = Object.entries(CCTP_SOURCES).map(([key, s]) => ({ key, ...s }))
const Claim = z.object({
  source: z.enum(Object.keys(CCTP_SOURCES) as [string, ...string[]]),
  tx_hash: z
    .string()
    .trim()
    .regex(/^0x[0-9a-fA-F]{64}$/, 'tx_hash must be a 0x… transaction hash'),
})

type Row = typeof cctpClaims.$inferSelect

const iso = (ms: number) => new Date(ms).toISOString()

function claimJson(r: Row) {
  const source = SOURCES.find((s) => s.domain === r.sourceDomain)
  return {
    id: r.id,
    object: 'cctp_claim' as const,
    source: source?.key ?? String(r.sourceDomain),
    source_name: source?.name ?? `Domain ${r.sourceDomain}`,
    source_tx: r.sourceTx,
    source_tx_url: source ? `${source.explorer}/tx/${r.sourceTx}` : null,
    status: r.status,
    amount: r.amountUnits ? fromBaseUnits(BigInt(r.amountUnits)) : null,
    fee: r.feeUnits ? fromBaseUnits(BigInt(r.feeUnits)) : null,
    mint_tx: r.mintTx,
    problem: r.problem,
    created_at: iso(r.createdAt),
    updated_at: iso(r.updatedAt),
  }
}

export function cctpRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/cctp', requireBusiness(deps))
  app.use('/v1/cctp/*', requireBusiness(deps))
  app.use('/v1/cctp/*', async (_c, next) => {
    if (isMainnet)
      throw new ApiError(
        404,
        'not_available',
        'Money in from other chains is testnet-only for now.',
      )
    await next()
  })

  /**
   * Move a claim forward: once Circle has attested, check the message and mint. A message that
   * doesn't pay this business through Circle's forwarder is refused before Swipe spends a fee.
   */
  const progress = async (r: Row, account: string): Promise<Row> => {
    if (r.status !== 'waiting') return r
    const got = await deps.chain.cctpAttestation(r.sourceDomain, r.sourceTx)
    if (!got || got.status !== 'complete' || !got.message || !got.attestation) return r
    const set = async (patch: Partial<Row>) => {
      const next = { ...patch, updatedAt: deps.now() }
      await deps.db.update(cctpClaims).set(next).where(eq(cctpClaims.id, r.id))
      return { ...r, ...next }
    }
    let m: ReturnType<typeof parseCctpMessage>
    try {
      m = parseCctpMessage(got.message)
    } catch {
      return set({ status: 'refused', problem: 'Circle returned a message Swipe cannot read.' })
    }
    if (m.destinationDomain !== STELLAR_DOMAIN)
      return set({ status: 'refused', problem: 'This burn was not sent to Stellar.' })
    if (!viaForwarder(m))
      return set({
        status: 'refused',
        problem: "This burn doesn't go through Circle's Stellar forwarder, so it can't be claimed.",
      })
    if (m.forwardTo !== account)
      return set({ status: 'refused', problem: 'This burn pays a different Stellar account.' })
    const amount = toStellarUnits(m.amount6 - m.feeExecuted6)
    const fee = toStellarUnits(m.feeExecuted6)
    try {
      const minted = await deps.chain.cctpMint(got.message, got.attestation)
      return set({
        status: 'minted',
        amountUnits: amount.toString(),
        feeUnits: fee.toString(),
        mintTx: minted.hash,
      })
    } catch (err) {
      // Most often: already minted (anyone may submit it). Leave it waiting with the reason.
      const why = err instanceof ChainRejected ? err.message : String(err)
      return set({ problem: why.slice(0, 300) })
    }
  }

  /** How a payer on another chain sends USDC to this business. */
  app.get('/v1/cctp', (c) => {
    const business = c.get('business')
    const forwarder = contractBytes32(CCTP_TESTNET.forwarder)
    return c.json({
      destination_domain: STELLAR_DOMAIN,
      recipient: business.account,
      forwarder: CCTP_TESTNET.forwarder,
      mint_recipient: forwarder,
      destination_caller: forwarder,
      hook_data: forwarderHookData(business.account),
      /** CCTP fast transfer: final in seconds, for a small fee capped by max_fee. */
      min_finality_threshold: 1000,
      sources: SOURCES.map((s) => ({
        key: s.key,
        name: s.name,
        domain: s.domain,
        chain_id: s.chainId,
        token_messenger: s.tokenMessenger,
        usdc: s.usdc,
      })),
    })
  })

  /** "I burned USDC for you on another chain": Swipe takes it from here. */
  app.post('/v1/cctp/claims', async (c) => {
    const business = c.get('business')
    const body = Claim.parse(await c.req.json())
    const source = CCTP_SOURCES[body.source as keyof typeof CCTP_SOURCES]
    const tx = body.tx_hash.toLowerCase()
    const now = deps.now()
    const row: Row = {
      id: newId('cc'),
      businessId: business.id,
      sourceDomain: source.domain,
      sourceTx: tx,
      status: 'waiting',
      amountUnits: null,
      feeUnits: null,
      mintTx: null,
      problem: null,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await deps.db.insert(cctpClaims).values(row)
    } catch (err) {
      if (!isUniqueViolation(err)) throw err
      const [seen] = await deps.db
        .select()
        .from(cctpClaims)
        .where(and(eq(cctpClaims.sourceDomain, source.domain), eq(cctpClaims.sourceTx, tx)))
      if (!seen || seen.businessId !== business.id)
        throw new ApiError(409, 'already_claimed', 'Another business already claimed this burn.')
      return c.json(claimJson(await progress(seen, business.account)))
    }
    return c.json(claimJson(await progress(row, business.account)), 201)
  })

  app.get('/v1/cctp/claims', async (c) => {
    const business = c.get('business')
    const rows = await deps.db
      .select()
      .from(cctpClaims)
      .where(eq(cctpClaims.businessId, business.id))
      .orderBy(desc(cctpClaims.createdAt))
      .limit(50)
    return c.json({ object: 'list', data: rows.map(claimJson) })
  })

  app.get('/v1/cctp/claims/:id', async (c) => {
    const business = c.get('business')
    const [row] = await deps.db
      .select()
      .from(cctpClaims)
      .where(and(eq(cctpClaims.id, c.req.param('id')), eq(cctpClaims.businessId, business.id)))
    if (!row) throw new ApiError(404, 'not_found', 'No such claim.')
    return c.json(claimJson(await progress(row, business.account)))
  })

  return app
}
