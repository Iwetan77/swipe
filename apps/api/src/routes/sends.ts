import { ChainRejected } from '@swipe/chain'
import { fromBaseUnits, toBaseUnits } from '@swipe/sdk'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import type { Deps } from '../context.js'
import { ApiError } from '../errors.js'
import { readRecipient } from '../recipient.js'
import { rateLimit } from '../relay.js'
import { refusal } from './checkout.js'

/*
 * Send money out of a Swipe account, to another Swipe account or any Stellar wallet. Public, and
 * harmless: this only looks an address up and builds the transfer. It moves nothing until the
 * account's owner signs it with their passkey, and the relay carries it (POST /v1/relay).
 */

const Prepare = z.object({
  account: z.string().regex(/^C[A-Z2-7]{55}$/, 'That is not a Swipe account.'),
  to: z.string().trim().max(120),
  amount: z.string().trim(),
})

export function sendRoutes(deps: Deps) {
  const app = new Hono()
  const lookLimit = rateLimit(120, 60 * 60_000, deps.now)

  /** Who is at an address: asked while the sender is still typing the amount. */
  app.get('/v1/recipients/:address', async (c) => {
    lookLimit(clientIp(c))
    return c.json(await readRecipient(deps, c.req.param('address').trim()))
  })

  app.post('/v1/sends/prepare', async (c) => {
    const body = Prepare.parse(await c.req.json())
    let units: bigint
    try {
      units = toBaseUnits(body.amount)
    } catch {
      throw new ApiError(400, 'invalid_amount', `"${body.amount}" is not an amount like 12.50.`)
    }
    if (units <= 0n) throw new ApiError(400, 'invalid_amount', 'Send more than zero.')
    const to = await readRecipient(deps, body.to)
    if (to.account === body.account)
      throw new ApiError(422, 'same_account', 'That is your own account.')
    try {
      const call = await deps.chain.prepareSend({
        from: body.account,
        to: body.to,
        amount: units,
      })
      return c.json({
        recipient: to,
        amount: fromBaseUnits(units),
        func: call.func,
        auth: call.auth,
        latest_ledger: call.latestLedger,
      })
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', refusal(err.message))
      throw err
    }
  })

  return app
}
