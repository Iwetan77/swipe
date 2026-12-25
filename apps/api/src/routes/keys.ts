import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { contracts, type OwnerAction, type SpendKeyState, type SpendRules } from '@swipe/chain'
import { toBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness } from '../auth.js'
import { config } from '../config.js'
import type { Deps, Env } from '../context.js'
import { approvalRequests, businesses, type KeyPeriod, spendKeys } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newId } from '../ids.js'
import { approvalJson, type KeyRow, keyJson } from '../serialize.js'

/*
 * Spend keys. The owner creates a key here (Swipe makes the keypair and shows the secret once),
 * adds it to their smart account with their passkey, and tells Swipe which rule it landed in;
 * Swipe checks that on-chain before calling the key active. Freezing, approving and changing
 * rules are calls the owner signs with their passkey: Swipe prepares them and the relay pays
 * the fee. The rules themselves are enforced by the spend policy contract, not by this API.
 */

/** Ledgers per period, at ~5 seconds a ledger. A "month" is 30 days. */
export const PERIOD_LEDGERS: Record<KeyPeriod, number> = {
  day: 17_280,
  week: 120_960,
  month: 518_400,
}
const SECONDS_PER_LEDGER = 5
/** How long an owner's approval stays usable: about a day. */
const APPROVAL_LEDGERS = 17_280
/** A key holder's signed request must be this fresh. */
const REQUEST_WINDOW_MS = 5 * 60_000

const address = z
  .string()
  .refine(
    (a) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a),
    'must be a Stellar address (G... or C...)',
  )
const money = z.string().regex(/^\d+(\.\d{1,7})?$/, 'a decimal amount, e.g. "20" or "4.50"')

const Create = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(['staff', 'agent', 'card']),
  asset: z.enum(['USDC', 'EURC']).default('USDC'),
  limit: money,
  period: z.enum(['day', 'week', 'month']).default('day'),
  max_payment: money.optional(),
  approval_over: money.optional(),
  payees: z.array(address).max(20).default([]),
  /** Unix ms the key stops working. */
  expires_at: z.number().int().positive().optional(),
})

const Activate = z.object({ rule_id: z.number().int().nonnegative() })

const Action = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['freeze', 'unfreeze', 'clear_approvals']) }),
  z.object({
    action: z.literal('set_rules'),
    limit: money,
    max_payment: money.optional(),
    approval_over: money.optional(),
    payees: z.array(address).max(20),
  }),
])

const FreezeAll = z.object({ frozen: z.boolean() })

const Ask = z.object({
  public_key: z.string().refine((k) => StrKey.isValidEd25519PublicKey(k), 'a G... public key'),
  to: address,
  amount: money,
  note: z.string().trim().max(140).optional(),
  /** Unix ms the holder signed at. */
  signed_at: z.number().int(),
  /** Base64 Ed25519 signature of `approvalMessage(...)` by the key. */
  signature: z.string(),
})

const Confirm = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/) })

/** What a key holder signs to ask for an approval. */
export const approvalMessage = (p: {
  public_key: string
  to: string
  amount: string
  signed_at: number
}) => `swipe:approval:${p.public_key}:${p.to}:${p.amount}:${p.signed_at}`

const units = (s: string | undefined) => (s ? toBaseUnits(s) : 0n)

/** The chain's form of a key's rules, from what the owner typed. */
function toRules(r: {
  limit: string
  period: KeyPeriod
  max_payment?: string
  approval_over?: string
  payees: string[]
}): SpendRules {
  const rules: SpendRules = {
    limit: units(r.limit),
    periodLedgers: PERIOD_LEDGERS[r.period],
    maxPayment: units(r.max_payment),
    approvalOver: units(r.approval_over),
    payees: r.payees,
  }
  if (rules.limit <= 0n)
    throw new ApiError(400, 'invalid_rules', 'The limit must be more than zero.')
  if (rules.maxPayment > 0n && rules.approvalOver > rules.maxPayment)
    throw new ApiError(
      400,
      'invalid_rules',
      'The approval amount must not be above the largest single payment, or nothing could be approved.',
    )
  return rules
}

const sameRules = (a: SpendRules, b: SpendRules) =>
  a.limit === b.limit &&
  a.periodLedgers === b.periodLedgers &&
  a.maxPayment === b.maxPayment &&
  a.approvalOver === b.approvalOver &&
  a.payees.length === b.payees.length &&
  a.payees.every((p, i) => p === b.payees[i])

export function keyRoutes(deps: Deps) {
  const app = new Hono<Env>()
  for (const path of ['/v1/keys', '/v1/keys/*', '/v1/approval_requests', '/v1/approval_requests/*'])
    app.use(path, requireBusiness(deps))

  const rowFor = async (businessId: string, id: string) => {
    const [row] = await deps.db
      .select()
      .from(spendKeys)
      .where(and(eq(spendKeys.id, id), eq(spendKeys.businessId, businessId)))
    if (!row) throw new ApiError(404, 'not_found', 'No such key.')
    return row
  }

  /** The key's live state from the chain, when it's on the account. */
  const chainState = async (account: string, row: KeyRow): Promise<SpendKeyState | null> =>
    row.ruleId === null || row.status !== 'active'
      ? null
      : deps.chain.readSpendKey(account, row.ruleId).catch(() => null)

  const prepared = (call: { func: string; auth: string[]; latestLedger: number }) => ({
    func: call.func,
    auth: call.auth,
    latest_ledger: call.latestLedger,
  })

  /** Create a key. The secret is in this response only; Swipe doesn't keep it. */
  app.post('/v1/keys', async (c) => {
    const b = c.get('business')
    const body = Create.parse(await c.req.json())
    const rules = toRules(body)
    const now = deps.now()
    if (body.expires_at !== undefined && body.expires_at <= now + 60_000)
      throw new ApiError(400, 'invalid_expiry', 'The key must stay valid for at least a minute.')
    const validUntilLedger =
      body.expires_at === undefined
        ? null
        : (await deps.chain.latestLedger()) +
          Math.floor((body.expires_at - now) / 1000 / SECONDS_PER_LEDGER)
    const keypair = Keypair.random()
    const row = {
      id: newId('key'),
      businessId: b.id,
      kind: body.kind,
      name: body.name,
      publicKey: keypair.publicKey(),
      asset: body.asset,
      token: body.asset === 'USDC' ? contracts.usdc : contracts.eurc,
      limit: rules.limit.toString(),
      period: body.period,
      maxPayment: rules.maxPayment.toString(),
      approvalOver: rules.approvalOver.toString(),
      payees: JSON.stringify(rules.payees),
      expiresAt: body.expires_at ?? null,
      validUntilLedger,
      ruleId: null,
      status: 'pending' as const,
      createdAt: now,
    }
    await deps.db.insert(spendKeys).values(row)
    return c.json(
      {
        ...keyJson(row, null),
        secret: keypair.secret(),
        install: {
          account: b.account,
          token: row.token,
          spend_policy: contracts.spendPolicy,
          valid_until_ledger: validUntilLedger,
          /** The rules in base units and ledgers, exactly as the passkey must install them. */
          rules: {
            limit_units: rules.limit.toString(),
            period_ledgers: rules.periodLedgers,
            max_payment_units: rules.maxPayment.toString(),
            approval_over_units: rules.approvalOver.toString(),
            payees: rules.payees,
          },
        },
      },
      201,
    )
  })

  app.get('/v1/keys', async (c) => {
    const b = c.get('business')
    const rows = await deps.db
      .select()
      .from(spendKeys)
      .where(eq(spendKeys.businessId, b.id))
      .orderBy(desc(spendKeys.createdAt))
    const live = rows.filter((r) => r.status !== 'removed')
    const states = await Promise.all(live.map((r) => chainState(b.account, r)))
    const allFrozen = await deps.chain.allKeysFrozen(b.account).catch(() => false)
    return c.json({
      object: 'list',
      all_frozen: allFrozen,
      data: live.map((r, i) => keyJson(r, states[i] ?? null)),
    })
  })

  /** Freeze or unfreeze every key on the account: returns the call for the owner to sign. */
  app.post('/v1/keys/freeze_all', async (c) => {
    const b = c.get('business')
    const { frozen } = FreezeAll.parse(await c.req.json())
    const action: OwnerAction = { fn: frozen ? 'freeze_all' : 'unfreeze_all' }
    return c.json(prepared(await deps.chain.prepareOwnerAction(b.account, action)))
  })

  app.get('/v1/keys/:id', async (c) => {
    const b = c.get('business')
    const row = await rowFor(b.id, c.req.param('id'))
    return c.json(keyJson(row, await chainState(b.account, row)))
  })

  /** The owner added the key with their passkey; check the chain before calling it active. */
  app.post('/v1/keys/:id/activate', async (c) => {
    const b = c.get('business')
    const row = await rowFor(b.id, c.req.param('id'))
    const { rule_id } = Activate.parse(await c.req.json())
    const [rule, state] = await Promise.all([
      deps.chain.readKeyRule(b.account, rule_id),
      deps.chain.readSpendKey(b.account, rule_id),
    ])
    const fail = (why: string) => {
      throw new ApiError(422, 'key_not_on_account', `Rule ${rule_id} on ${b.account} ${why}.`)
    }
    if (!rule) fail('does not exist')
    if (!rule?.keys.includes(row.publicKey)) fail('is not signed by this key')
    if (rule?.contract !== row.token) fail(`does not cover ${row.asset}`)
    if (!rule?.hasSpendPolicy || !state) fail("does not have Swipe's spend policy")
    if (state && !sameRules(state.rules, keyRulesOf(row))) fail('has different rules')
    if ((rule?.validUntil ?? null) !== row.validUntilLedger) fail('has a different expiry')
    await deps.db
      .update(spendKeys)
      .set({ ruleId: rule_id, status: 'active' })
      .where(eq(spendKeys.id, row.id))
    const updated = { ...row, ruleId: rule_id, status: 'active' as const }
    return c.json(keyJson(updated, state))
  })

  /** Prepare an owner action on one key (freeze, unfreeze, clear approvals, change rules). */
  app.post('/v1/keys/:id/actions', async (c) => {
    const b = c.get('business')
    const row = await rowFor(b.id, c.req.param('id'))
    if (row.status !== 'active' || row.ruleId === null)
      throw new ApiError(409, 'key_not_active', 'This key is not on the account yet.')
    const body = Action.parse(await c.req.json())
    const ruleId = row.ruleId
    const action: OwnerAction =
      body.action === 'set_rules'
        ? { fn: 'set_rules', ruleId, rules: toRules({ ...body, period: row.period }) }
        : { fn: body.action, ruleId }
    return c.json(prepared(await deps.chain.prepareOwnerAction(b.account, action)))
  })

  /** After the owner changed a key's rules on-chain, copy them into Swipe's record. */
  app.post('/v1/keys/:id/sync', async (c) => {
    const b = c.get('business')
    const row = await rowFor(b.id, c.req.param('id'))
    if (row.ruleId === null)
      throw new ApiError(409, 'key_not_active', 'This key is not on the account yet.')
    if (row.status === 'active') {
      const rule = await deps.chain.readKeyRule(b.account, row.ruleId)
      if (!rule) {
        // The owner removed the rule from the account: the key is gone.
        await deps.db.update(spendKeys).set({ status: 'removed' }).where(eq(spendKeys.id, row.id))
        return c.json(keyJson({ ...row, status: 'removed' }, null))
      }
    }
    const state = await chainState(b.account, row)
    if (state) {
      const r = state.rules
      await deps.db
        .update(spendKeys)
        .set({
          limit: r.limit.toString(),
          maxPayment: r.maxPayment.toString(),
          approvalOver: r.approvalOver.toString(),
          payees: JSON.stringify(r.payees),
        })
        .where(eq(spendKeys.id, row.id))
    }
    const [fresh] = await deps.db.select().from(spendKeys).where(eq(spendKeys.id, row.id))
    return c.json(keyJson(fresh ?? row, state))
  })

  app.get('/v1/approval_requests', async (c) => {
    const b = c.get('business')
    const status = c.req.query('status')
    const rows = await deps.db
      .select({ req: approvalRequests, key: spendKeys })
      .from(approvalRequests)
      .innerJoin(spendKeys, eq(spendKeys.id, approvalRequests.keyId))
      .where(
        and(
          eq(approvalRequests.businessId, b.id),
          status === 'pending' || status === 'approved' || status === 'declined'
            ? eq(approvalRequests.status, status)
            : undefined,
        ),
      )
      .orderBy(desc(approvalRequests.createdAt))
    return c.json({ object: 'list', data: rows.map((r) => approvalJson(r.req, r.key)) })
  })

  const requestFor = async (businessId: string, id: string) => {
    const [r] = await deps.db
      .select({ req: approvalRequests, key: spendKeys })
      .from(approvalRequests)
      .innerJoin(spendKeys, eq(spendKeys.id, approvalRequests.keyId))
      .where(and(eq(approvalRequests.id, id), eq(approvalRequests.businessId, businessId)))
    if (!r) throw new ApiError(404, 'not_found', 'No such approval request.')
    if (r.req.status !== 'pending')
      throw new ApiError(409, 'already_decided', `This request was already ${r.req.status}.`)
    if (r.key.ruleId === null || r.key.status !== 'active')
      throw new ApiError(409, 'key_not_active', 'The key behind this request is not active.')
    return { req: r.req, key: r.key, ruleId: r.key.ruleId }
  }

  /** The owner swiped to approve: the `approve` call for their passkey to sign. */
  app.post('/v1/approval_requests/:id/prepare', async (c) => {
    const b = c.get('business')
    const { req, ruleId } = await requestFor(b.id, c.req.param('id'))
    const action: OwnerAction = {
      fn: 'approve',
      ruleId,
      to: req.to,
      amount: BigInt(req.amount),
      validForLedgers: APPROVAL_LEDGERS,
    }
    return c.json(prepared(await deps.chain.prepareOwnerAction(b.account, action)))
  })

  /** After the approval landed on-chain: check it's there, then mark the request approved. */
  app.post('/v1/approval_requests/:id/confirm', async (c) => {
    const b = c.get('business')
    const { req, key, ruleId } = await requestFor(b.id, c.req.param('id'))
    const { hash } = Confirm.parse(await c.req.json())
    const state = await deps.chain.readSpendKey(b.account, ruleId)
    const onChain = state?.approvals.some((a) => a.to === req.to && a.amount === BigInt(req.amount))
    if (!onChain)
      throw new ApiError(
        422,
        'not_approved_on_chain',
        'The chain has no approval for this payment yet.',
      )
    const decided = { status: 'approved' as const, decidedAt: deps.now(), approveTx: hash }
    await deps.db.update(approvalRequests).set(decided).where(eq(approvalRequests.id, req.id))
    const json = approvalJson({ ...req, ...decided }, key)
    deps.publish(b.id, { type: 'approval_request.approved', data: json })
    return c.json(json)
  })

  app.post('/v1/approval_requests/:id/decline', async (c) => {
    const b = c.get('business')
    const { req, key } = await requestFor(b.id, c.req.param('id'))
    const decided = { status: 'declined' as const, decidedAt: deps.now() }
    await deps.db.update(approvalRequests).set(decided).where(eq(approvalRequests.id, req.id))
    const json = approvalJson({ ...req, ...decided }, key)
    deps.publish(b.id, { type: 'approval_request.declined', data: json })
    return c.json(json)
  })

  // ---- For key holders (staff, agents, cards): no API key, they prove they hold the key. ----

  /** What a key is for: the account, rule and token it pays from. Public, like the chain. */
  app.get('/v1/key_info/:public_key', async (c) => {
    const [row] = await deps.db
      .select()
      .from(spendKeys)
      .where(eq(spendKeys.publicKey, c.req.param('public_key')))
    if (row?.status !== 'active' || row.ruleId === null)
      throw new ApiError(404, 'not_found', 'No active Swipe key with that public key.')
    const [b] = await deps.db.select().from(businesses).where(eq(businesses.id, row.businessId))
    if (!b) throw new ApiError(404, 'not_found', 'No active Swipe key with that public key.')
    return c.json({
      object: 'key_info',
      public_key: row.publicKey,
      name: row.name,
      kind: row.kind,
      business: b.name,
      account: b.account,
      rule_id: row.ruleId,
      asset: row.asset,
      token: row.token,
      /** Where this Swipe's own payment links live, so a key knows one when it sees it. */
      web_url: config.webUrl,
    })
  })

  /** A key holder asks the owner to approve one payment, signing the request with the key. */
  app.post('/v1/key_requests', async (c) => {
    const body = Ask.parse(await c.req.json())
    const now = deps.now()
    if (Math.abs(now - body.signed_at) > REQUEST_WINDOW_MS)
      throw new ApiError(
        400,
        'stale_request',
        'Sign the request again: it is more than 5 minutes old.',
      )
    let valid = false
    try {
      valid = Keypair.fromPublicKey(body.public_key).verify(
        Buffer.from(approvalMessage(body)),
        Buffer.from(body.signature, 'base64'),
      )
    } catch {
      valid = false
    }
    if (!valid) throw new ApiError(401, 'bad_signature', 'The request is not signed by that key.')
    const [key] = await deps.db
      .select()
      .from(spendKeys)
      .where(eq(spendKeys.publicKey, body.public_key))
    if (key?.status !== 'active')
      throw new ApiError(404, 'not_found', 'No active Swipe key with that public key.')
    const amount = toBaseUnits(body.amount)
    if (amount <= 0n)
      throw new ApiError(400, 'invalid_amount', 'The amount must be more than zero.')
    const row = {
      id: newId('apr'),
      businessId: key.businessId,
      keyId: key.id,
      to: body.to,
      amount: amount.toString(),
      note: body.note ?? null,
      status: 'pending' as const,
      createdAt: now,
      decidedAt: null,
      approveTx: null,
    }
    await deps.db.insert(approvalRequests).values(row)
    const json = approvalJson(row, key)
    deps.publish(key.businessId, { type: 'approval_request.created', data: json })
    return c.json(json, 201)
  })

  /** The holder checks on their request (its id is unguessable). */
  app.get('/v1/key_requests/:id', async (c) => {
    const [r] = await deps.db
      .select({ req: approvalRequests, key: spendKeys })
      .from(approvalRequests)
      .innerJoin(spendKeys, eq(spendKeys.id, approvalRequests.keyId))
      .where(eq(approvalRequests.id, c.req.param('id')))
    if (!r) throw new ApiError(404, 'not_found', 'No such request.')
    return c.json(approvalJson(r.req, r.key))
  })

  return app
}

/** A key row's rules in the chain's form. */
export function keyRulesOf(row: KeyRow): SpendRules {
  return {
    limit: BigInt(row.limit),
    periodLedgers: PERIOD_LEDGERS[row.period],
    maxPayment: BigInt(row.maxPayment),
    approvalOver: BigInt(row.approvalOver),
    payees: JSON.parse(row.payees) as string[],
  }
}
