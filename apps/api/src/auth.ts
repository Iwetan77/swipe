import { eq } from 'drizzle-orm'
import { createMiddleware } from 'hono/factory'
import type { Deps, Env } from './context.js'
import { businesses } from './db/schema.js'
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
    const [business] = await deps.db
      .select()
      .from(businesses)
      .where(eq(businesses.apiKeyHash, sha256(key)))
    if (!business) throw new ApiError(401, 'unauthorized', 'That API key is not valid.')
    c.set('business', business)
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
