import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { contracts, smartAccounts } from '@swipe/chain'
import { and, desc, eq, isNotNull, ne } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness, requireOwnKey } from '../auth.js'
import { clientIp } from '../client-ip.js'
import type { Deps, Env } from '../context.js'
import { appKeys, businesses } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { newApiKey, newId, newWebhookSecret, sha256 } from '../ids.js'
import { rateLimit } from '../relay.js'

const Register = z.object({
  name: z.string().trim().min(1).max(80),
  account: z
    .string()
    .refine((a) => StrKey.isValidContract(a), 'must be a smart account address (C...)'),
  webhook_url: z.url().optional(),
})

const Activate = z.object({ rule_id: z.number().int().nonnegative() })
const AppKey = z.object({ name: z.string().trim().min(1).max(60) })
const Update = z.object({
  webhook_url: z.url().nullable().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  brand_color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i, 'Give the colour as #rrggbb.')
    .toLowerCase()
    .nullable()
    .optional(),
})

export function businessRoutes(deps: Deps) {
  const app = new Hono<Env>()
  const registerLimit = rateLimit(30, 60 * 60_000, deps.now)

  /**
   * Register a business for a smart account. Returns its secret API key (shown once) and the
   * public half of a fresh invoicing key. The owner adds that key to their account under a rule
   * that covers only the invoice registry, then calls /v1/business/activate.
   */
  app.post('/v1/businesses', async (c) => {
    registerLimit(clientIp(c))
    const body = Register.parse(await c.req.json())
    const apiKey = newApiKey()
    const invoicing = Keypair.random()
    const row = {
      id: newId('biz'),
      name: body.name,
      account: body.account,
      apiKeyHash: sha256(apiKey),
      invoicingSecret: invoicing.secret(),
      invoicingRuleId: null,
      webhookUrl: body.webhook_url ?? null,
      webhookSecret: newWebhookSecret(),
      createdAt: deps.now(),
    }
    await deps.db.insert(businesses).values(row)
    return c.json(
      {
        id: row.id,
        name: row.name,
        account: row.account,
        api_key: apiKey,
        webhook_secret: row.webhookSecret,
        invoicing_key: {
          public_key: invoicing.publicKey(),
          // Everything the owner's wallet needs to add the rule.
          rule: {
            context: { type: 'call_contract', contract: contracts.invoiceRegistry },
            signer: {
              type: 'ed25519',
              verifier: smartAccounts.ed25519Verifier,
              public_key: invoicing.publicKey(),
            },
            name: 'swipe-invoicing',
          },
        },
        activated: false,
      },
      201,
    )
  })

  app.use('/v1/business', requireBusiness(deps))
  app.use('/v1/business/*', requireBusiness(deps))

  app.get('/v1/business', (c) => c.json(businessJson(c.get('business'))))

  /** The secret that signs this business's webhooks, so its app can check they are Swipe's. */
  app.get('/v1/business/webhook_secret', requireOwnKey, (c) =>
    c.json({ webhook_secret: c.get('business').webhookSecret }),
  )

  /** Keys for the business's own apps. Each is shown once, and can be ended on its own. */
  app.get('/v1/business/app_keys', requireOwnKey, async (c) => {
    const rows = await deps.db
      .select()
      .from(appKeys)
      .where(eq(appKeys.businessId, c.get('business').id))
      .orderBy(desc(appKeys.createdAt))
    return c.json({ data: rows.map(appKeyJson) })
  })

  app.post('/v1/business/app_keys', requireOwnKey, async (c) => {
    const { name } = AppKey.parse(await c.req.json())
    const business = c.get('business')
    const have = await deps.db
      .select({ id: appKeys.id })
      .from(appKeys)
      .where(eq(appKeys.businessId, business.id))
    if (have.length >= 20)
      throw new ApiError(409, 'too_many_keys', 'You have 20 app keys. End one you don’t use first.')
    const secret = newApiKey()
    const row = {
      id: newId('ak'),
      businessId: business.id,
      name,
      keyHash: sha256(secret),
      hint: secret.slice(-4),
      createdAt: deps.now(),
      usedAt: null,
    }
    await deps.db.insert(appKeys).values(row)
    return c.json({ ...appKeyJson(row), secret }, 201)
  })

  app.delete('/v1/business/app_keys/:id', requireOwnKey, async (c) => {
    const mine = and(
      eq(appKeys.id, c.req.param('id')),
      eq(appKeys.businessId, c.get('business').id),
    )
    const [row] = await deps.db.select().from(appKeys).where(mine)
    if (!row) throw new ApiError(404, 'not_found', 'No such key.')
    await deps.db.delete(appKeys).where(mine)
    return c.json({ id: row.id, deleted: true })
  })

  app.patch('/v1/business', requireOwnKey, async (c) => {
    const body = Update.parse(await c.req.json())
    const b = c.get('business')
    await deps.db
      .update(businesses)
      .set({
        ...(body.webhook_url !== undefined ? { webhookUrl: body.webhook_url } : {}),
        ...(body.name ? { name: body.name } : {}),
        ...(body.brand_color !== undefined ? { brandColor: body.brand_color } : {}),
      })
      .where(eq(businesses.id, b.id))
    const [updated] = await deps.db.select().from(businesses).where(eq(businesses.id, b.id))
    return c.json(businessJson(updated ?? b))
  })

  /** Confirm the invoicing key is on the account: the chain must accept a signed dry run. */
  app.post('/v1/business/activate', async (c) => {
    const { rule_id } = Activate.parse(await c.req.json())
    const b = c.get('business')
    const taken = await deps.db
      .select({ id: businesses.id })
      .from(businesses)
      .where(
        and(
          eq(businesses.account, b.account),
          isNotNull(businesses.invoicingRuleId),
          ne(businesses.id, b.id),
        ),
      )
    if (taken.length)
      throw new ApiError(409, 'account_taken', 'Another business already uses this account.')
    const ok = await deps.chain.checkInvoicingKey({
      account: b.account,
      ruleId: rule_id,
      secret: b.invoicingSecret,
    })
    if (!ok)
      throw new ApiError(
        422,
        'invoicing_key_missing',
        `Rule ${rule_id} on ${b.account} does not let the invoicing key use the invoice registry.`,
      )
    await deps.db
      .update(businesses)
      .set({ invoicingRuleId: rule_id })
      .where(eq(businesses.id, b.id))
    return c.json({ ...businessJson({ ...b, invoicingRuleId: rule_id }) })
  })

  return app
}

const appKeyJson = (k: typeof appKeys.$inferSelect) => ({
  id: k.id,
  object: 'app_key' as const,
  name: k.name,
  hint: k.hint,
  created_at: new Date(k.createdAt).toISOString(),
  used_at: k.usedAt === null ? null : new Date(k.usedAt).toISOString(),
})

function businessJson(b: Env['Variables']['business']) {
  return {
    id: b.id,
    object: 'business' as const,
    name: b.name,
    account: b.account,
    activated: b.invoicingRuleId !== null,
    invoicing_rule_id: b.invoicingRuleId,
    invoicing_key: Keypair.fromSecret(b.invoicingSecret).publicKey(),
    webhook_url: b.webhookUrl,
    brand_color: b.brandColor,
  }
}
