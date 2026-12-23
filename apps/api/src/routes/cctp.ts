import {
  CCTP_SOURCES,
  CCTP_TESTNET,
  contractBytes32,
  forwarderHookData,
  isMainnet,
  STELLAR_DOMAIN,
} from '@swipe/chain'
import { fromBaseUnits } from '@swipe/sdk'
import { desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { requireBusiness } from '../auth.js'
import type { Deps, Env } from '../context.js'
import { cctpClaims } from '../db/index.js'
import { ApiError } from '../errors.js'

/*
 * Money in from other chains. Swipe's CCTP watcher brings USDC burned to a business's account
 * in by itself (watcher/cctp.ts). These routes say how a payer's wallet sends it, and list what
 * has arrived.
 */

const SOURCES = Object.entries(CCTP_SOURCES).map(([key, s]) => ({ key, ...s }))

type Row = typeof cctpClaims.$inferSelect

const iso = (ms: number) => new Date(ms).toISOString()

function claimJson(r: Row) {
  const source = SOURCES.find((s) => s.domain === r.sourceDomain)
  return {
    id: r.id,
    object: 'arrival' as const,
    source: source?.key ?? String(r.sourceDomain),
    source_name: source?.name ?? `Domain ${r.sourceDomain}`,
    source_tx: r.sourceTx,
    source_tx_url: source ? `${source.explorer}/tx/${r.sourceTx}${source.cluster}` : null,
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
        'Money in from other chains is not available here yet.',
      )
    await next()
  })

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

  /** USDC that arrived, or is on its way, from other chains. */
  app.get('/v1/cctp/arrivals', async (c) => {
    const business = c.get('business')
    const rows = await deps.db
      .select()
      .from(cctpClaims)
      .where(eq(cctpClaims.businessId, business.id))
      .orderBy(desc(cctpClaims.createdAt))
      .limit(50)
    return c.json({ object: 'list', data: rows.map(claimJson) })
  })

  return app
}
