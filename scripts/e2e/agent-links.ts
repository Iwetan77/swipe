/**
 * An agent pays a business's ordinary Swipe links, on testnet: a checkout an app opened, a payment
 * link, and an invoice the owner has to approve first. It uses the one-file program the website
 * hands out (`/swipe.tgz`), run the way an AI app runs it, so the setup is checked too. Past its
 * limit the chain refuses, and a paid link is never paid twice.
 */
import '../lib/load-env.js'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { xdr } from '@stellar/stellar-sdk'
import {
  addScopedKey,
  addSpendKey,
  contracts,
  createPasskeyAccount,
  ensureUsdc,
  passkeyKit,
  signForAccount,
  tokenBalance,
  transferFrom,
  VirtualPasskey,
} from '@swipe/chain'
import { Swipe } from '@swipe/sdk'
import { startApi } from '../lib/api-process.js'
import { recordTx } from '../lib/deployments.js'
import { testnetKey } from '../lib/env.js'

const CENT = 100_000n
const API_PORT = Number(process.env.E2E_API_PORT ?? 8799) + 6
/** Where links point. Nothing has to answer there: the agent knows its own Swipe's links. */
const WEB_URL = 'http://localhost:3999'
const step = (s: string) => console.log(`\n> ${s}`)
class Failed extends Error {}
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Failed(what)
  console.log(`  ok  ${what}`)
}

const sponsor = await testnetKey('SWIPE_SPONSOR_SECRET')
const work = mkdtempSync(join(tmpdir(), 'swipe-agent-links-'))
const api = await startApi(API_PORT, { WEB_URL })
let mcp: Client | null = null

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

async function business(name: string) {
  const kit = passkeyKit(new VirtualPasskey())
  const created = await createPasskeyAccount(kit, `${name}-${Date.now()}`, sponsor)
  const reg = await call<{
    api_key: string
    invoicing_key: { public_key: string; rule: { name: string; context: { contract: string } } }
  }>('/v1/businesses', {
    method: 'POST',
    body: JSON.stringify({ name, account: created.contractId }),
  })
  return {
    kit,
    account: created.contractId,
    apiKey: reg.api_key,
    invoicing: reg.invoicing_key,
  }
}

try {
  step('a florist sells; a bakery gives its agent a key: $1 a day, ask the owner above $0.30')
  await ensureUsdc(sponsor, 200n * CENT)
  const [florist, buyer] = await Promise.all([business('Bloom Florist'), business("Ada's Bakery")])
  const swipe = new Swipe({ apiKey: florist.apiKey, baseUrl: api.url })
  const rule = await addScopedKey(
    florist.kit,
    florist.invoicing.rule.context.contract,
    florist.invoicing.public_key,
    florist.invoicing.rule.name,
    sponsor,
  )
  check((await swipe.business.activate(rule.ruleId)).activated, 'the florist can take payments')
  await transferFrom(sponsor, contracts.usdc, buyer.account, 150n * CENT)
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
      name: 'Shopping agent',
      kind: 'agent',
      limit: '1.00',
      approval_over: '0.30',
    }),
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
  check(true, "the key is on the bakery's account")

  step('the program the website hands out starts as an MCP server')
  execFileSync(process.execPath, ['apps/web/scripts/agent.mjs'])
  execFileSync('tar', ['-xzf', 'apps/web/public/swipe.tgz', '-C', work])
  mcp = new Client({ name: 'agent-links-gate', version: '1' })
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(work, 'package/swipe.mjs'), 'mcp'],
      cwd: work,
      env: {
        PATH: process.env.PATH ?? '',
        SWIPE_KEY: made.secret,
        SWIPE_API_URL: api.url,
      },
      stderr: 'inherit',
    }),
  )
  const agent = mcp
  const payTool = async (args: Record<string, unknown>) => {
    const res = (await agent.callTool({ name: 'swipe_pay', arguments: args }, undefined, {
      timeout: 180_000,
    })) as { isError?: boolean; content: { text: string }[] }
    const text = res.content.map((c) => c.text).join('\n')
    if (res.isError) return { refused: text, tx: '', receipt: null }
    const out = JSON.parse(text) as { paid: { transaction: string } | null; body: string }
    return {
      refused: null,
      tx: (out.paid?.transaction ?? '').split('/').pop() as string,
      receipt: JSON.parse(out.body) as { paid: boolean; to: string; amount: string },
    }
  }
  const held = () => tokenBalance(contracts.usdc, florist.account, sponsor.publicKey())

  step("1. a checkout the florist's own app opened, $0.20")
  const order = await swipe.paymentIntents.create(
    { amount: '0.20', description: 'Roses' },
    { idempotencyKey: 'roses' },
  )
  const first = await payTool({ url: order.checkout_url, max: '0.25' })
  check(first.receipt?.paid === true, `the agent paid it${first.refused ?? ''}`)
  check((await held()) === 20n * CENT, 'the florist holds $0.20')
  check(
    (await swipe.paymentIntents.retrieve(order.id)).status === 'paid',
    "and the florist's order says paid",
  )
  recordTx('agentCheckoutPay', first.tx, 'an agent key pays an ordinary $0.20 Swipe checkout')
  const again = await payTool({ url: order.checkout_url })
  check(Boolean(again.refused?.includes('already paid')), 'asked again, it does not pay twice')

  step('2. a payment link that lets the customer choose, $0.10')
  const tips = await swipe.links.create({ title: 'Tips' }, { idempotencyKey: 'tips' })
  const open = await payTool({ url: tips.url })
  check(Boolean(open.refused?.includes('choose how much')), 'with no amount it asks how much')
  const second = await payTool({ url: tips.url, amount: '0.10' })
  check(second.receipt?.paid === true, `then it paid${second.refused ?? ''}`)
  check((await held()) === 30n * CENT, 'the florist holds $0.30')

  step('3. a $0.50 invoice is above $0.30: the owner is asked, and approves')
  const invoice = await swipe.invoices.create(
    {
      customer: { name: "Ada's Bakery" },
      lines: [{ description: 'Table flowers', quantity: 1, unit_amount: '0.50' }],
      due_date: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
    },
    { idempotencyKey: 'flowers' },
  )
  const dear = await payTool({ url: invoice.checkout_url, max: '0.40' })
  check(Boolean(dear.refused?.includes('more than')), 'above its own cap it stops by itself')
  const owner = (async () => {
    for (let i = 0; i < 60; i++) {
      await new Promise((res) => setTimeout(res, 1500))
      const asks = await call<{ data: { id: string }[] }>('/v1/approval_requests?status=pending', {
        key: buyer.apiKey,
      })
      const ask = asks.data[0]
      if (!ask) continue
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
      return true
    }
    return false
  })()
  const [third, approved] = await Promise.all([payTool({ url: invoice.checkout_url }), owner])
  check(approved, 'the owner approved one payment with the passkey')
  check(third.receipt?.paid === true, `the agent paid the invoice${third.refused ?? ''}`)
  check((await held()) === 80n * CENT, 'the florist holds $0.80')
  recordTx('agentInvoicePay', third.tx, 'an agent key pays a $0.50 invoice its owner approved')

  step('4. $0.80 is spent; another $0.25 would pass $1')
  const more = await swipe.paymentIntents.create({ amount: '0.25' }, { idempotencyKey: 'more' })
  const last = await payTool({ url: more.checkout_url })
  check(Boolean(last.refused?.includes('over the limit')), 'the chain refuses it')
  check((await held()) === 80n * CENT, 'and the florist received nothing more')

  console.log('\nagent-links: an agent paid ordinary Swipe links from a business, inside its rules')
} catch (err) {
  console.error(err instanceof Failed ? `FAIL: ${err.message}` : err)
  process.exitCode = 1
} finally {
  await mcp?.close().catch(() => {})
  api.stop()
  rmSync(work, { recursive: true, force: true })
}
process.exit(process.exitCode ?? 0)
