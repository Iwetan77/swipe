/**
 * Agents gate, on testnet: x402 with Swipe on both sides.
 *
 *   - A merchant (a Swipe business) charges $0.05 for an API route with `swipe.protect`.
 *   - Another business gives an AI agent a key: $0.25 a day, ask the owner above $0.10. The key
 *     is made through the Swipe API and installed with the owner's passkey, as the dashboard does.
 *   - The agent runs `swipe pay <url>`: it pays from the business account, Swipe's facilitator
 *     settles it with the fee sponsored, and the merchant's account receives the money.
 *   - A $0.15 report needs the owner: the agent asks, the owner approves one payment on-chain,
 *     and the agent pays.
 *   - Past its daily limit, the chain refuses the agent and nothing is paid.
 *
 * Every payment is a real testnet transaction, recorded in DEPLOYMENTS.json.
 */
import '../lib/load-env.js'
import { serve } from '@hono/node-server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { xdr } from '@stellar/stellar-sdk'
import {
  addSpendKey,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  passkeyKit,
  readSpendKey,
  signForAccount,
  tokenBalance,
  transferFrom,
  txUrl,
  VirtualPasskey,
} from '@swipe/chain'
import { PayRefused, pay } from '@swipe/cli'
import { Swipe } from '@swipe/sdk'
import { Hono } from 'hono'
import { startApi } from '../lib/api-process.js'
import { recordRejection, recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const CENT = 100_000n
const API_PORT = Number(process.env.E2E_API_PORT ?? 8799) + 2
const SHOP_PORT = API_PORT + 1
const step = (s: string) => console.log(`\n> ${s}`)
class Failed extends Error {}
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Failed(what)
  console.log(`  ok  ${what}`)
}
const dollars = (u: bigint) => `$${(Number(u) / 1e7).toFixed(2)}`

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
  const merchant = await business('Market Data Co')
  const swipe = new Swipe({ apiKey: merchant.apiKey, baseUrl: api.url })
  const app = new Hono()
  app.use('/report', swipe.protect('GET /report', '$0.05', { description: 'Daily prices' }))
  app.use('/deep', swipe.protect('GET /deep', '$0.15', { description: 'Full history' }))
  app.get('/report', (c) => c.json({ rice: '1.20', beans: '0.95' }))
  app.get('/deep', (c) => c.json({ history: 'all of it' }))
  shop = serve({ fetch: app.fetch, port: SHOP_PORT })
  const shopUrl = `http://localhost:${SHOP_PORT}`
  const unpaid = await fetch(`${shopUrl}/report`)
  check(unpaid.status === 402, 'without paying, the report answers 402 with its price')
  console.log(`  merchant account ${merchant.account}`)

  step('another business gives its agent a key: $0.25 a day, ask the owner above $0.10')
  await ensureUsdc(sponsor, 200n * CENT)
  const buyer = await business("Ada's Bakery")
  await transferFrom(sponsor, contracts.usdc, buyer.account, 100n * CENT)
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
    body: JSON.stringify({
      name: 'Pricing agent',
      kind: 'agent',
      limit: '0.25',
      approval_over: '0.10',
    }),
  })
  const r = made.install.rules
  const { ruleId, tx: added } = await addSpendKey(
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
  check(true, `the agent key is on the account as rule ${ruleId} and Swipe checked it on-chain`)
  console.log(`  ${txUrl(added.hash)}`)

  const merchantBalance = () => tokenBalance(contracts.usdc, merchant.account, sponsor.publicKey())
  const agent = {
    secret: made.secret,
    api: api.url,
    log: (s: string) => console.log(`  [agent] ${s}`),
  }

  step('1. the agent runs `swipe pay` on the $0.05 report')
  const before = await merchantBalance()
  const first = await pay({ ...agent, url: `${shopUrl}/report` })
  console.log(`  endpoint answered ${first.status}: ${first.body.slice(0, 300)}`)
  check(first.status === 200 && first.body.includes('rice'), 'the report came back after paying')
  check(
    (await merchantBalance()) - before === 5n * CENT,
    "the merchant's account received $0.05 from the bakery's account",
  )
  check(Boolean(first.paid?.tx), 'settled on-chain by the facilitator, fee sponsored')
  recordTx('agentX402Pay', first.paid?.tx as string, 'an agent key pays a $0.05 x402 route')
  console.log(`  ${txUrl(first.paid?.tx as string)}`)

  step('2. the $0.15 history is above $0.10: the agent asks, the owner swipes to approve')
  const owner = (async () => {
    for (;;) {
      await new Promise((res) => setTimeout(res, 2000))
      const asks = await call<{ data: { id: string; amount: string }[] }>(
        '/v1/approval_requests?status=pending',
        { key: buyer.apiKey },
      )
      const ask = asks.data[0]
      if (!ask) continue
      console.log(`  [owner] ${ask.amount} waiting; approving with the passkey`)
      const prep = await call<{ func: string; auth: string[]; latest_ledger: number }>(
        `/v1/approval_requests/${ask.id}/prepare`,
        { method: 'POST', key: buyer.apiKey, body: '{}' },
      )
      const signed = await signForAccount(
        buyer.kit,
        buyer.account,
        prep.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, 'base64')),
        prep.latest_ledger + 60,
      )
      const sent = await call<{ hash: string }>('/v1/relay', {
        method: 'POST',
        body: JSON.stringify({ func: prep.func, auth: signed.map((a) => a.toXDR('base64')) }),
      })
      await call(`/v1/approval_requests/${ask.id}/confirm`, {
        method: 'POST',
        key: buyer.apiKey,
        body: JSON.stringify({ hash: sent.hash }),
      })
      return sent.hash
    }
  })()
  const second = await pay({ ...agent, url: `${shopUrl}/deep` })
  const approveTx = await owner
  check(second.approved === true, 'the agent waited for the owner')
  check(second.status === 200 && second.body.includes('history'), 'then paid and got the history')
  recordTx('agentApprove', approveTx, "the owner approves one $0.15 payment for the agent's key")
  recordTx('agentX402Approved', second.paid?.tx as string, 'the agent pays the approved $0.15')
  console.log(`  ${txUrl(second.paid?.tx as string)}`)
  const state = await readSpendKey(buyer.account, ruleId, sponsor.publicKey())
  check(state.spent === 20n * CENT, `the key has spent ${dollars(state.spent)} of $0.25 today`)
  check(state.approvals.length === 0, 'the approval is used up')

  step('3. the same key in an AI client over MCP: two more reports would pass $0.25')
  // The real stdio server, as an MCP client (Claude, Cursor, ...) would start it.
  const mcp = new Client({ name: 'agents-gate', version: '1' })
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'packages/mcp/src/bin.ts'],
      env: {
        ...(process.env as Record<string, string>),
        SWIPE_KEY: made.secret,
        SWIPE_API_URL: api.url,
      },
      stderr: 'inherit',
    }),
  )
  type ToolText = { isError?: boolean; content: { type: string; text: string }[] }
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await mcp.callTool({ name, arguments: args })) as ToolText
    return { isError: res.isError === true, text: res.content.map((c) => c.text).join('\n') }
  }
  const tools = (await mcp.listTools()).tools.map((t) => t.name).sort()
  check(tools.join(',') === 'swipe_key,swipe_pay', `the MCP server offers ${tools.join(' and ')}`)
  const status = JSON.parse((await tool('swipe_key')).text) as {
    spent: string
    left: string
    asks_owner_above: string
  }
  check(
    status.spent === '$0.20' && status.left === '$0.05' && status.asks_owner_above === '$0.10',
    `swipe_key reads the chain: spent ${status.spent}, ${status.left} left, asks above ${status.asks_owner_above}`,
  )
  const third = await tool('swipe_pay', { url: `${shopUrl}/report`, max: '0.10' })
  const thirdBody = JSON.parse(third.text) as {
    status: number
    paid: { transaction: string } | null
    body: string
  }
  check(
    !third.isError && thirdBody.status === 200 && thirdBody.body.includes('rice'),
    'swipe_pay pays the third report ($0.05, $0.25 spent) and returns it',
  )
  recordTx(
    'agentMcpPay',
    (thirdBody.paid?.transaction ?? '').split('/').pop() as string,
    "an AI client pays a $0.05 x402 route through Swipe's MCP server, with an agent key",
  )
  const held = await merchantBalance()
  const fourth = await tool('swipe_pay', { url: `${shopUrl}/report` })
  check(
    fourth.isError &&
      fourth.text.endsWith('The chain refuses this payment: over the limit for this period.'),
    `swipe_pay is refused at the limit: "${fourth.text.split('\n').pop()}"`,
  )
  check((await merchantBalance()) === held, 'the merchant received nothing more')
  await mcp.close()
  recordRejection('agentOverLimit', {
    what: 'an agent key past its $0.25 daily limit tries a $0.05 x402 route (through MCP)',
    reason: 'over the limit for this period',
  })

  console.log('\nagents: an agent key paid x402 routes from a business account, inside its rules')
} catch (err) {
  console.error(err instanceof Failed ? `FAIL: ${err.message}` : err)
  process.exitCode = 1
} finally {
  shop?.close()
  api.stop()
}
process.exit(process.exitCode ?? 0)
