/**
 * MPP gate, on testnet: a Swipe merchant charges over MPP (the Machine Payments Protocol,
 * `stellar` method, `charge` intent), and two kinds of payer pay it.
 *
 *   - A merchant charges $0.05 for a route with `swipe.protect`. Unpaid, the route answers 402
 *     with both an x402 offer and an MPP challenge.
 *   - An agent key ($0.05 a day) pays over MPP from its business's smart account: the chain checks
 *     the key's rules, Swipe settles it with the fee sponsored, and the merchant is paid. A second
 *     payment is past the limit, and the chain refuses it.
 *   - A plain Stellar wallet pays the same route with the stock @stellar/mpp client, unmodified.
 *
 * Every payment is a real testnet transaction, recorded in DEPLOYMENTS.json.
 */
import '../lib/load-env.js'
import { serve } from '@hono/node-server'
import { Keypair } from '@stellar/stellar-sdk'
import {
  addSpendKey,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  friendbot,
  network,
  passkeyKit,
  tokenBalance,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { PayRefused, pay } from '@swipe/cli'
import { payWithStockClient } from '@swipe/mpp-stock'
import { Swipe } from '@swipe/sdk'
import { Hono } from 'hono'
import { startApi } from '../lib/api-process.js'
import { recordRejection, recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const CENT = 100_000n
const API_PORT = Number(process.env.E2E_API_PORT ?? 8799) + 5
const SHOP_PORT = API_PORT + 1
const step = (s: string) => console.log(`\n> ${s}`)
class Failed extends Error {}
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Failed(what)
  console.log(`  ok  ${what}`)
}

const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
const api = await startApi(API_PORT)
let shop: ReturnType<typeof serve> | null = null

async function call<T>(path: string, init: RequestInit & { key?: string } = {}): Promise<T> {
  const res = await fetch(`${api.url}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
    },
  })
  const json = (await res.json()) as T & { error?: { message: string } }
  if (!res.ok) throw new Error(`${path}: ${json.error?.message ?? res.status}`)
  return json
}

/** A Swipe business: a passkey smart account, registered with the API. */
async function business(name: string) {
  const kit = passkeyKit(new VirtualPasskey())
  const created = await createPasskeyAccount(kit, `${name}-${Date.now()}`, sponsor)
  const reg = await call<{ api_key: string }>('/v1/businesses', {
    method: 'POST',
    body: JSON.stringify({ name, account: created.contractId }),
  })
  return { kit, account: created.contractId, apiKey: reg.api_key }
}

try {
  step('a merchant charges $0.05 for its report, with swipe.protect')
  const merchant = await business('Weather Feed')
  const swipe = new Swipe({ apiKey: merchant.apiKey, baseUrl: api.url })
  const app = new Hono()
  app.use('/report', swipe.protect('GET /report', '$0.05', { description: 'Rain tomorrow' }))
  app.get('/report', (c) => c.json({ lagos: 'rain after 3pm' }))
  shop = serve({ fetch: app.fetch, port: SHOP_PORT })
  const url = `http://localhost:${SHOP_PORT}/report`
  const unpaid = await fetch(url)
  check(unpaid.status === 402, 'without paying, the report answers 402')
  check(Boolean(unpaid.headers.get('payment-required')), 'the 402 carries an x402 offer')
  const challenge = unpaid.headers.get('www-authenticate') ?? ''
  check(
    /^Payment\s/.test(challenge) && challenge.includes('method="stellar"'),
    'and an MPP challenge: method "stellar", intent "charge"',
  )
  const asked = await fetch(url, { headers: { 'accept-payment': 'stellar/charge' } })
  check(
    asked.status === 402 &&
      !asked.headers.get('payment-required') &&
      /^Payment\s/.test(asked.headers.get('www-authenticate') ?? ''),
    'a client that asks for MPP (Accept-Payment) gets the MPP challenge alone',
  )
  const merchantBalance = () => tokenBalance(contracts.usdc, merchant.account, sponsor.publicKey())

  step('a business gives its agent a key: $0.05 a day')
  await ensureUsdc(sponsor, 100n * CENT)
  const buyer = await business('Farm Planner')
  await transferFrom(sponsor, contracts.usdc, buyer.account, 50n * CENT)
  const made = await call<{
    id: string
    secret: string
    public_key: string
    name: string
    install: {
      token: string
      valid_until_ledger: number | null
      rules: {
        limit_units: string
        period_ledgers: number
        max_payment_units: string
        approval_over_units: string
        payees: string[]
      }
    }
  }>('/v1/keys', {
    method: 'POST',
    key: buyer.apiKey,
    body: JSON.stringify({ name: 'Weather agent', kind: 'agent', limit: '0.05' }),
  })
  const r = made.install.rules
  const { ruleId } = await addSpendKey(
    buyer.kit,
    {
      publicKey: made.public_key,
      name: made.name,
      token: made.install.token,
      rules: {
        limit: BigInt(r.limit_units),
        periodLedgers: r.period_ledgers,
        maxPayment: BigInt(r.max_payment_units),
        approvalOver: BigInt(r.approval_over_units),
        payees: r.payees,
      },
      validUntilLedger: made.install.valid_until_ledger ?? undefined,
    },
    sponsor,
  )
  await call(`/v1/keys/${made.id}/activate`, {
    method: 'POST',
    key: buyer.apiKey,
    body: JSON.stringify({ rule_id: ruleId }),
  })
  check(true, `the agent key is on the account as rule ${ruleId}`)
  const agent = {
    secret: made.secret,
    api: api.url,
    via: 'mpp' as const,
    log: (s: string) => console.log(`  [agent] ${s}`),
  }

  step('1. the agent pays over MPP from its business account')
  const before = await merchantBalance()
  const first = await pay({ ...agent, url })
  console.log(`  endpoint answered ${first.status}: ${first.body.slice(0, 200)}`)
  check(first.status === 200 && first.body.includes('rain'), 'the report came back after paying')
  check(first.via === 'mpp', 'it paid with MPP, not x402')
  check(Boolean(first.paid?.tx), 'the Payment-Receipt names the settling transaction')
  check(
    (await merchantBalance()) - before === 5n * CENT,
    "the merchant's account received $0.05 from the planner's account",
  )
  recordTx('mppAgentPay', first.paid?.tx as string, 'an agent key pays a $0.05 MPP charge')
  console.log(`  ${txUrl(first.paid?.tx as string)}`)

  step('2. a second report would pass the $0.05 day')
  const held = await merchantBalance()
  let refused = ''
  try {
    await pay({ ...agent, url })
  } catch (err) {
    if (!(err instanceof PayRefused)) throw err
    refused = err.message
  }
  check(
    refused === 'The chain refuses this payment: over the limit for this period.',
    `refused: "${refused}"`,
  )
  check((await merchantBalance()) === held, 'the merchant received nothing more')
  recordRejection('mppAgentOverLimit', {
    what: 'an agent key past its $0.05 daily limit tries a $0.05 MPP charge',
    reason: 'over the limit for this period',
  })

  step('3. a plain Stellar wallet pays with the stock @stellar/mpp client')
  const wallet = Keypair.random()
  await friendbot(wallet.publicKey())
  await ensureUsdc(wallet, 10n * CENT)
  const before3 = await merchantBalance()
  const stock = await payWithStockClient({ url, secret: wallet.secret(), rpcUrl: network.rpcUrl })
  console.log(`  endpoint answered ${stock.status}: ${stock.body.slice(0, 200)}`)
  check(stock.status === 200 && stock.body.includes('rain'), 'the report came back after paying')
  check(Boolean(stock.reference), 'with a Payment-Receipt')
  check(
    (await merchantBalance()) - before3 === 5n * CENT,
    "the merchant's account received $0.05 from the wallet",
  )
  recordTx('mppStockPay', stock.reference as string, 'the stock @stellar/mpp client pays $0.05')
  console.log(`  ${txUrl(stock.reference as string)}`)

  console.log('\nmpp: a Swipe merchant charged over MPP; an agent key and a stock MPP client paid')
} catch (err) {
  console.error(err instanceof Failed ? `FAIL: ${err.message}` : err)
  process.exitCode = 1
} finally {
  shop?.close()
  api.stop()
}
process.exit(process.exitCode ?? 0)
