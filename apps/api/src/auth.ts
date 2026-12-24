import { eq } from 'drizzle-orm'
import { createMiddleware } from 'hono/factory'
import type { Deps, Env } from './context.js'
import { appKeys, businesses } from './db/schema.js'
import { ApiError } from './errors.js'
import { sha256 } from './ids.js'

/** Bearer API key -> the business it belongs to. */
export const requireBusiness = (deps: Deps) =>
  createMiddleware<Env>(async (c, next) => {
    const header = c.req.header('authorization') ?? ''
    const key = /^Bearer\s+(sk_\S+)$/i.exec(header)?.[1]
    if (!key)
      throw new ApiError(
        401,
        'unauthorized',
        'Send your secret key as "Authorization: Bearer sk_...".',
      )
    const hash = sha256(key)
    let [business] = await deps.db.select().from(businesses).where(eq(businesses.apiKeyHash, hash))
    c.set('app', !business)
    if (!business) {
      const [app] = await deps.db.select().from(appKeys).where(eq(appKeys.keyHash, hash))
      if (app) {
        ;[business] = await deps.db
          .select()
          .from(businesses)
          .where(eq(businesses.id, app.businessId))
        // Once an hour is enough to tell a key in use from a forgotten one.
        if (deps.now() - (app.usedAt ?? 0) > 3_600_000)
          await deps.db.update(appKeys).set({ usedAt: deps.now() }).where(eq(appKeys.id, app.id))
      }
    }
    if (!business) throw new ApiError(401, 'unauthorized', 'That API key is not valid.')
    c.set('business', business)
    await next()
  })

/** Only the business itself, signed in with its own first key: not one of its apps. */
export const requireOwnKey = createMiddleware<Env>(async (c, next) => {
  if (c.get('app'))
    throw new ApiError(403, 'app_key', 'An app’s key can’t do this. Sign in to Swipe instead.')
  await next()
})

/** Routes that move money or issue invoices need the business's invoicing key to be on-chain. */
export function requireActive(business: Env['Variables']['business']) {
  if (business.invoicingRuleId === null)
    throw new ApiError(
      409,
      'not_activated',
      'Add the invoicing key to your account first (POST /v1/business/activate).',
    )
}
