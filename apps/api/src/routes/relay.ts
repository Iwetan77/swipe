import { StrKey, xdr } from '@stellar/stellar-sdk'
import {
  ChainRejected,
  contracts,
  isMainnet,
  missingContracts,
  smartAccounts,
  Unconfirmed,
} from '@swipe/chain'
import { eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { clientIp } from '../client-ip.js'
import { config } from '../config.js'
import type { Deps } from '../context.js'
import { kv } from '../db/schema.js'
import { ApiError } from '../errors.js'
import { classifyRelay, rateLimit } from '../relay.js'

const Relay = z.object({ func: z.string(), auth: z.array(z.string()).max(10) })
const Faucet = z.object({
  account: z.string().refine((a) => StrKey.isValidContract(a), 'must be an account address (C...)'),
})

/** Test dollars per account from the testnet faucet: 5 USDC. */
export const FAUCET_UNITS = 50_000_000n

/** What the relay will sponsor calls to, on the selected network. */
export const relayTargets = () => ({
  accountWasmHash: smartAccounts.accountWasmHash,
  spendPolicy: contracts.spendPolicy,
  tokens: [contracts.usdc, contracts.eurc],
  payoutBatch: missingContracts().includes('payoutBatch') ? null : contracts.payoutBatch,
})

export function relayRoutes(deps: Deps) {
  const app = new Hono()
  const relayLimit = rateLimit(30, 60 * 60_000, deps.now)
  const faucetLimit = rateLimit(5, 60 * 60_000, deps.now)

  /**
   * Submit, with the fee sponsored: a passkey account's deploy, its own admin calls, the owner's
   * actions on its keys, a key's payment out of it, or the owner's batch payout.
   */
  app.post('/v1/relay', async (c) => {
    relayLimit(clientIp(c))
    const body = Relay.parse(await c.req.json())
    let func: xdr.HostFunction
    let auth: xdr.SorobanAuthorizationEntry[]
    try {
      func = xdr.HostFunction.fromXdr(body.func, 'base64')
      auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'))
    } catch {
      throw new ApiError(400, 'invalid_xdr', 'func and auth must be base64 XDR.')
    }
    const call = classifyRelay(func, auth, relayTargets())
    if (
      call.kind !== 'deploy_account' &&
      (await deps.chain.contractWasm(call.account)) !== smartAccounts.accountWasmHash
    )
      throw new ApiError(400, 'not_relayable', 'Swipe only sponsors calls on Swipe accounts.')
    try {
      const sent = await deps.chain.submitSponsored(func, auth)
      return c.json({ hash: sent.hash, ledger: sent.ledger ?? null, kind: call.kind })
    } catch (err) {
      if (err instanceof ChainRejected) throw new ApiError(422, 'refused', err.message)
      if (err instanceof Unconfirmed) {
        // It went out and may still land. A payout is read back from the chain by its hash;
        // anything else must not be called refused, or somebody would do it twice.
        if (call.kind === 'payout') return c.json({ hash: err.hash, ledger: null, kind: call.kind })
        throw new ApiError(
          504,
          'unconfirmed',
          'We couldn’t confirm that yet. Check before you try again.',
        )
      }
      throw err
    }
  })

  /** Testnet only: 5 test USDC, once per Swipe account, so a new payer can try a payment. */
  app.post('/v1/faucet', async (c) => {
    if (isMainnet) throw new ApiError(404, 'not_found', 'There is no faucet on mainnet.')
    faucetLimit(clientIp(c))
    const { account } = Faucet.parse(await c.req.json())
    const key = `faucet:${account}`
    const [seen] = await deps.db.select().from(kv).where(eq(kv.key, key))
    if (seen)
      throw new ApiError(409, 'already_funded', 'This account already got its starter dollars.')
    if ((await deps.chain.contractWasm(account)) !== smartAccounts.accountWasmHash)
      throw new ApiError(400, 'not_a_swipe_account', 'Starter dollars go to Swipe accounts only.')
    // However many addresses ask, only so many accounts are funded in a day.
    const day = `faucet.day:${new Date(deps.now()).toISOString().slice(0, 10)}`
    const [given] = await deps.db.select().from(kv).where(eq(kv.key, day))
    if (Number(given?.value ?? 0) >= config.faucetPerDay)
      throw new ApiError(
        429,
        'faucet_empty',
        'Today’s starter dollars are all given out. Try tomorrow.',
      )
    await deps.db
      .insert(kv)
      .values({ key: day, value: '1' })
      .onConflictDoUpdate({ target: kv.key, set: { value: sql`${kv.value} + 1` } })
    await deps.db.insert(kv).values({ key, value: String(deps.now()) })
    const sent = await deps.chain.sendTestDollars(account, FAUCET_UNITS)
    return c.json({ hash: sent.hash, amount: '5', asset: 'USDC' })
  })

  return app
}
