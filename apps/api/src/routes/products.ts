import { toBaseUnits } from '@swipe/sdk'
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { requireBusiness } from '../auth.js'
import type { Deps, Env } from '../context.js'
import { products } from '../db/schema.js'
import { newId } from '../ids.js'
import { productJson } from '../serialize.js'

const Create = z.object({
  name: z.string().trim().min(1).max(80),
  /** Decimal dollars (or euros), e.g. "4.50". Stored as integer base units. */
  price: z.string(),
  asset: z.enum(['USDC', 'EURC']).default('USDC'),
})

export function productRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/products', requireBusiness(deps))
  app.use('/v1/products/*', requireBusiness(deps))

  app.post('/v1/products', async (c) => {
    const body = Create.parse(await c.req.json())
    const price = toBaseUnits(body.price)
    if (price <= 0n) throw new RangeError('price must be more than zero')
    const row = {
      id: newId('prod'),
      businessId: c.get('business').id,
      name: body.name,
      price: price.toString(),
      asset: body.asset,
      createdAt: deps.now(),
    }
    await deps.db.insert(products).values(row)
    return c.json(productJson(row), 201)
  })

  app.get('/v1/products', async (c) => {
    const rows = await deps.db
      .select()
      .from(products)
      .where(eq(products.businessId, c.get('business').id))
      .orderBy(desc(products.createdAt))
    return c.json({ data: rows.map(productJson) })
  })

  app.get('/v1/products/:id', async (c) => {
    const [row] = await deps.db
      .select()
      .from(products)
      .where(and(eq(products.id, c.req.param('id')), eq(products.businessId, c.get('business').id)))
    return row
      ? c.json(productJson(row))
      : c.json({ error: { code: 'not_found', message: 'No such product.' } }, 404)
  })

  return app
}
