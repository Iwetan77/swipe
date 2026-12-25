import { StrKey } from '@stellar/stellar-sdk'
import { alreadyRun, ChainRejected, MAX_PAYOUT_LINES } from '@swipe/chain'
import { fromBaseUnits, readAmount, toBaseUnits } from '@swipe/sdk'
import { and, desc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireActive, requireBusiness } from '../auth.js'
import { config } from '../config.js'
import type { Deps, Env } from '../context.js'
import { isUniqueViolation, type PayoutLineRow, payouts } from '../db/index.js'
import { ApiError } from '../errors.js'
import { newId, sha256 } from '../ids.js'
import { refusal } from './checkout.js'
import { stableJson, TOKENS } from './intents.js'

/*
 * Batch payouts: a business pays many people in one call to Swipe's payout-batch contract.
 * Swipe checks the list and prepares the call; the owner signs it with their passkey, because
 * this moves the business's own money and no server key may do that. After it lands, Swipe
 * reads each line's result from the contract's events.
 */

const LineIn = z.object({
  to: z.string().trim(),
  amount: z.string().trim(),
  label: z.string().trim().max(80).optional(),
})

const Create = z
  .object({
    name: z.string().trim().max(80).optional(),
    asset: z.enum(['USDC', 'EURC']).default('USDC'),
    /** A CSV of `address,amount,label` rows (a header row is fine). Or send `lines`. */
    csv: z.string().max(20_000).optional(),
    lines: z.array(LineIn).max(MAX_PAYOUT_LINES).optional(),
  })
  .refine((b) => (b.csv === undefined) !== (b.lines === undefined), {
    message: 'Send either csv or lines.',
  })

const Sent = z.object({ tx: z.string().regex(/^[0-9a-f]{64}$/, 'tx must be a transaction hash') })

type PayoutRow = typeof payouts.$inferSelect

/** Longer than an owner's approval stays good: after this, one that hasn't landed never will. */
const SIGNED_MS = 10 * 60_000

/** Split CSV text into rows of cells. Handles quoted cells ("Ada, Lagos") and blank lines. */
export function parseCsv(text: string): { row: number; cells: string[] }[] {
  const out: { row: number; cells: string[] }[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return
    const cells: string[] = []
    // One separator per line: a sheet with ; between its columns has commas inside its numbers.
    const between = ['\t', ';', ','].find((d) => raw.includes(d))
    let cell = ''
    let quoted = false
    for (let j = 0; j < raw.length; j++) {
      const ch = raw[j]
      if (quoted) {
        if (ch === '"' && raw[j + 1] === '"') {
          cell += '"'
          j++
        } else if (ch === '"') quoted = false
        else cell += ch
      } else if (ch === '"') quoted = true
      else if (ch === between) {
        cells.push(cell.trim())
        cell = ''
      } else cell += ch
    }
    cells.push(cell.trim())
    out.push({ row: i + 1, cells })
  })
  return out
}

/** Can this address receive a payment? A Stellar account (G...) or a contract account (C...). */
const isPayee = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a)

/**
 * Check every line and say what's wrong with each, by row, so a person can fix the sheet in one
 * go. Returns the lines in base units.
 */
export function checkLines(
  input: { row: number; to: string; amount: string; label?: string }[],
  account: string,
): PayoutLineRow[] {
  const problems: string[] = []
  const lines: PayoutLineRow[] = []
  for (const l of input) {
    const at = `Row ${l.row}`
    const to = l.to.trim().toUpperCase()
    if (!isPayee(to)) {
      problems.push(`${at}: "${l.to.slice(0, 20) || '(empty)'}" is not a Stellar address.`)
      continue
    }
    if (to === account) {
      problems.push(`${at}: that is this business's own account.`)
      continue
    }
    let units: bigint
    try {
      units = toBaseUnits(readAmount(l.amount) ?? '')
    } catch {
      problems.push(`${at}: "${l.amount}" is not an amount like 12.50.`)
      continue
    }
    if (units <= 0n) {
      problems.push(`${at}: the amount must be above zero.`)
      continue
    }
    lines.push({ to, amount_units: units.toString(), label: l.label?.trim() || null, result: null })
  }
  if (problems.length)
    throw new ApiError(
      422,
      'invalid_lines',
      problems.length > 6
        ? `${problems.slice(0, 6).join(' ')} And ${problems.length - 6} more.`
        : problems.join(' '),
    )
  if (!lines.length) throw new ApiError(422, 'invalid_lines', 'There is nobody to pay.')
  if (lines.length > MAX_PAYOUT_LINES)
    throw new ApiError(
      422,
      'invalid_lines',
      `One payout pays up to ${MAX_PAYOUT_LINES} people; this one has ${lines.length}. Split it.`,
    )
  return lines
}

/** CSV rows to lines: address, amount, then an optional label. Skips a header row. */
function csvLines(csv: string) {
  const rows = parseCsv(csv)
  const first = rows[0]
  let columns = 0
  if (first && !isPayee(first.cells[0]?.toUpperCase() ?? '')) {
    const head = first.cells.join(' ').toLowerCase()
    if (/address|wallet|account|to\b|amount|name/.test(head)) {
      rows.shift()
      columns = first.cells.length
    }
  }
  return rows.map(({ row, cells }) => {
    const [to = '', amount = '', next = ''] = cells
    // "1,200.00" or "12,50" without quotes comes apart at its comma. Say so; never pay the "1".
    const cut = cells.length !== columns && /^\$?\d+$/.test(amount) && /^\d+(\.\d+)?$/.test(next)
    return {
      row,
      to,
      amount: cut ? `${amount}, ${next}` : amount,
      label: cells.slice(2).join(', ') || undefined,
    }
  })
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString())

function payoutJson(p: PayoutRow) {
  const lines = JSON.parse(p.lines) as PayoutLineRow[]
  const sum = (ls: PayoutLineRow[]) => ls.reduce((n, l) => n + BigInt(l.amount_units), 0n)
  const paid = lines.filter((l) => l.result === 'paid')
  const failed = lines.filter((l) => l.result === 'failed')
  const total = sum(lines)
  return {
    id: p.id,
    object: 'payout' as const,
    batch: p.batch,
    name: p.name,
    asset: p.asset,
    status: p.status,
    amount: fromBaseUnits(total),
    amount_units: total.toString(),
    line_count: lines.length,
    paid_count: paid.length,
    paid_amount: fromBaseUnits(sum(paid)),
    failed_count: failed.length,
    failed_amount: fromBaseUnits(sum(failed)),
    lines: lines.map((l, index) => ({
      index,
      to: l.to,
      label: l.label,
      amount: fromBaseUnits(BigInt(l.amount_units)),
      amount_units: l.amount_units,
      result: l.result,
    })),
    dashboard_url: `${config.webUrl}/dashboard/payouts/${p.id}`,
    tx: p.txHash,
    created_at: iso(p.createdAt),
    sent_at: iso(p.sentAt),
    settled_at: iso(p.settledAt),
  }
}

export function payoutRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/payouts', requireBusiness(deps))
  app.use('/v1/payouts/*', requireBusiness(deps))

  const rowFor = async (businessId: string, id: string) => {
    const [row] = await deps.db
      .select()
      .from(payouts)
      .where(and(eq(payouts.id, id), eq(payouts.businessId, businessId)))
    if (!row) throw new ApiError(404, 'not_found', 'No such payout.')
    return row
  }

  /**
   * A payout the owner was given to sign, that nobody has reported sent. The page may have closed
   * or the network gone quiet after it went out, so the chain is asked before it is called unsent:
   * an owner who believes it never went would pay everyone again.
   */
  const recover = async (row: PayoutRow, account: string, sure = false): Promise<PayoutRow> => {
    if (row.status !== 'draft' || !(sure || row.preparedAt !== null)) return row
    const since = row.preparedAt ?? row.createdAt
    let ran: { hash: string | null } | null
    try {
      ran = await deps.chain.findPayout(account, BigInt(row.batch), since)
    } catch {
      return row
    }
    if (!ran && deps.now() - since > SIGNED_MS) {
      // The approval has run out and nothing went: it is unsent for certain, so stop asking.
      await deps.db.update(payouts).set({ preparedAt: null }).where(eq(payouts.id, row.id))
      return { ...row, preparedAt: null }
    }
    if (!ran?.hash) return row
    const sent = { status: 'sent' as const, txHash: ran.hash, sentAt: deps.now() }
    await deps.db.update(payouts).set(sent).where(eq(payouts.id, row.id))
    return { ...row, ...sent }
  }

  /**
   * A sent payout whose results aren't in yet: read them from the chain. Every line in the batch
   * must have its event; a transaction that failed, or wasn't this batch, leaves the payout
   * sent with nothing paid, and the owner can try again.
   */
  const settle = async (given: PayoutRow, account: string): Promise<PayoutRow> => {
    const row = await recover(given, account)
    if (row.status !== 'sent' || !row.txHash) return row
    const read = await deps.chain.readPayoutResults(row.txHash, account, BigInt(row.batch))
    // The network has never heard of it, long after it could still land: it didn't go.
    const lost =
      !read &&
      deps.now() - (row.sentAt ?? 0) > SIGNED_MS &&
      !(await deps.chain.findPayout(account, BigInt(row.batch), row.createdAt).catch(() => true))
    if (!read && !lost) return row
    const lines = JSON.parse(row.lines) as PayoutLineRow[]
    if (!read || read.lines.length !== lines.length) {
      // Not this batch, or it failed as a whole: nobody was paid. Back to draft to sign again.
      const back = {
        status: 'draft' as const,
        txHash: null,
        sentAt: null,
        preparedAt: null,
      }
      await deps.db.update(payouts).set(back).where(eq(payouts.id, row.id))
      return { ...row, ...back }
    }
    for (const r of read.lines) {
      const line = lines[r.index]
      if (!line || line.to !== r.to || line.amount_units !== r.amount.toString())
        throw new ApiError(502, 'chain_mismatch', 'The chain reports a different batch.')
      line.result = r.paid ? 'paid' : 'failed'
    }
    const done = {
      status: 'settled' as const,
      lines: JSON.stringify(lines),
      settledAt: deps.now(),
    }
    await deps.db.update(payouts).set(done).where(eq(payouts.id, row.id))
    return { ...row, ...done }
  }

  /** Make a payout from a CSV or a list. Nothing moves until the owner signs it. */
  app.post('/v1/payouts', async (c) => {
    const business = c.get('business')
    requireActive(business)
    const body = Create.parse(await c.req.json())
    const key = c.req.header('idempotency-key')?.trim() || null
    if (key && key.length > 200)
      throw new ApiError(400, 'invalid_idempotency_key', 'Idempotency-Key is too long.')
    const requestHash = sha256(stableJson(body))
    if (key) {
      const [seen] = await deps.db
        .select()
        .from(payouts)
        .where(and(eq(payouts.businessId, business.id), eq(payouts.idempotencyKey, key)))
      if (seen) {
        if (seen.requestHash !== requestHash)
          throw new ApiError(
            409,
            'idempotency_key_reused',
            'This Idempotency-Key was used with a different request.',
          )
        c.header('Idempotent-Replayed', 'true')
        return c.json(payoutJson(seen), 200)
      }
    }

    const input = body.csv
      ? csvLines(body.csv)
      : (body.lines ?? []).map((l, i) => ({ ...l, row: i + 1 }))
    const lines = checkLines(input, business.account)

    for (let attempt = 0; ; attempt++) {
      const [last] = await deps.db
        .select({ n: sql<number>`max(${payouts.batch})` })
        .from(payouts)
        .where(eq(payouts.businessId, business.id))
      const row: PayoutRow = {
        id: newId('po'),
        businessId: business.id,
        batch: (last?.n ?? 0) + 1,
        name: body.name || null,
        asset: body.asset,
        token: TOKENS[body.asset](),
        status: 'draft',
        lines: JSON.stringify(lines),
        idempotencyKey: key,
        requestHash,
        txHash: null,
        createdAt: deps.now(),
        sentAt: null,
        settledAt: null,
        preparedAt: null,
      }
      try {
        await deps.db.insert(payouts).values(row)
        return c.json(payoutJson(row), 201)
      } catch (err) {
        // Two payouts made at once took the same batch number: take the next one.
        if (!isUniqueViolation(err) || attempt >= 3) throw err
      }
    }
  })

  app.get('/v1/payouts', async (c) => {
    const business = c.get('business')
    const rows = await deps.db
      .select()
      .from(payouts)
      .where(eq(payouts.businessId, business.id))
      .orderBy(desc(payouts.batch))
      .limit(100)
    const settled = await Promise.all(rows.map((r) => settle(r, business.account)))
    return c.json({ object: 'list', data: settled.map(payoutJson) })
  })

  app.get('/v1/payouts/:id', async (c) => {
    const business = c.get('business')
    const row = await settle(await rowFor(business.id, c.req.param('id')), business.account)
    return c.json(payoutJson(row))
  })

  /** The contract call for the owner's passkey to sign: one signature pays every line. */
  app.post('/v1/payouts/:id/prepare', async (c) => {
    const business = c.get('business')
    requireActive(business)
    const row = await rowFor(business.id, c.req.param('id'))
    if (row.status !== 'draft')
      throw new ApiError(409, 'already_sent', 'This payout has already been sent.')
    const lines = JSON.parse(row.lines) as PayoutLineRow[]
    // The network pays a contract address nobody has deployed without a word, and the money is
    // gone. A classic wallet that can't take the money refuses its own line instead.
    const contractsPaid = [...new Set(lines.map((l) => l.to))].filter((a) => a.startsWith('C'))
    const code = await Promise.all(contractsPaid.map((a) => deps.chain.contractWasm(a)))
    const nowhere = contractsPaid.filter((_, i) => code[i] === null || code[i] === 'sac')
    if (nowhere.length) {
      const at = lines.flatMap((l, i) => (nowhere.includes(l.to) ? [i + 1] : []))
      throw new ApiError(
        422,
        'no_such_account',
        `There is no account at the address on line ${at.join(', ')}. Money sent there would be lost. Make the payout again without it.`,
      )
    }
    let call: Awaited<ReturnType<typeof deps.chain.preparePayout>>
    try {
      call = await deps.chain.preparePayout(
        business.account,
        BigInt(row.batch),
        row.token,
        lines.map((l, i) => ({ to: l.to, amount: BigInt(l.amount_units), reference: BigInt(i) })),
      )
    } catch (err) {
      if (alreadyRun(err)) {
        await settle(await recover(row, business.account, true), business.account)
        throw new ApiError(
          409,
          'already_sent',
          'This payout already went out. Don’t make it again.',
        )
      }
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
    await deps.db.update(payouts).set({ preparedAt: deps.now() }).where(eq(payouts.id, row.id))
    return c.json({ func: call.func, auth: call.auth, latest_ledger: call.latestLedger })
  })

  /** The owner sent it: remember the transaction and read the results if they're in. */
  app.post('/v1/payouts/:id/sent', async (c) => {
    const business = c.get('business')
    const row = await rowFor(business.id, c.req.param('id'))
    const { tx } = Sent.parse(await c.req.json())
    if (row.status === 'settled') return c.json(payoutJson(row))
    const sent = { status: 'sent' as const, txHash: tx, sentAt: deps.now() }
    await deps.db.update(payouts).set(sent).where(eq(payouts.id, row.id))
    return c.json(payoutJson(await settle({ ...row, ...sent }, business.account)))
  })

  return app
}
