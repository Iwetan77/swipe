import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { latestLedger, NULL_ACCOUNT, readSpendKey, txUrl } from '@swipe/chain'
import { keyInfo, PayRefused, pay } from '@swipe/cli'
import { z } from 'zod'

/*
 * Swipe for AI agents over MCP. An agent holding a Swipe key (made in the dashboard's Keys page)
 * gets two tools: see what it may spend, and pay for a URL that asks for payment. The money
 * comes from the business's account and the chain enforces the key's rules; above the key's
 * approval amount the owner is asked first and the tool waits for their swipe.
 */

const LEDGER_SECONDS = 5

/** Base units to dollars, to the cent. */
const usd = (u: bigint) => {
  const cents = (u + 50_000n) / 100_000n
  return `$${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
}

const period = (ledgers: number) => {
  const hours = (ledgers * LEDGER_SECONDS) / 3600
  if (Math.abs(hours - 24) < 1) return 'day'
  if (Math.abs(hours - 168) < 2) return 'week'
  if (hours >= 24 * 28 && hours <= 24 * 31) return 'month'
  return `${Math.round(hours)} hours`
}

/** What a key may spend right now, read from the chain. */
export async function keyStatus(o: { api: string; secret: string }) {
  const key = await keyInfo(o.api, o.secret)
  const [state, now] = await Promise.all([
    readSpendKey(key.account, key.rule_id, NULL_ACCOUNT),
    latestLedger(),
  ])
  const r = state.rules
  // The chain resets the spend at the next payment once the period is over.
  const spent = now >= state.windowStart + r.periodLedgers ? 0n : state.spent
  const left = r.limit > spent ? r.limit - spent : 0n
  return {
    key: key.name,
    kind: key.kind,
    business: key.business,
    pays_from: key.account,
    asset: key.asset,
    frozen: state.frozen,
    limit: `${usd(r.limit)} a ${period(r.periodLedgers)}`,
    spent: usd(spent),
    left: usd(left),
    max_per_payment: r.maxPayment > 0n ? usd(r.maxPayment) : 'no cap',
    asks_owner_above: r.approvalOver > 0n ? usd(r.approvalOver) : 'never asks',
    only_pays: r.payees.length ? r.payees : 'anyone',
  }
}

export function createSwipeMcp(o: {
  api: string
  secret: string
  /** How long swipe_pay waits for the owner to approve, in ms. */
  waitMs?: number
}) {
  const server = new McpServer({ name: 'swipe', version: '0.1.0' })

  server.registerTool(
    'swipe_key',
    {
      title: 'What this key may spend',
      description:
        "Shows which business this Swipe key spends for, its limit, what it has spent this period, what's left, the most it may pay at once, and the amount above which the owner must approve. Read from the chain.",
      inputSchema: {},
    },
    async () => {
      try {
        const status = await keyStatus(o)
        return { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: (err as Error).message }] }
      }
    },
  )

  server.registerTool(
    'swipe_pay',
    {
      title: 'Pay a link or a URL',
      description:
        "Pays from the business's account with this key. Give it a Swipe checkout, invoice or payment link and it pays the business and returns the receipt. Give it any other URL and it fetches it; if that answers 402 Payment Required (x402 or MPP), it pays and returns the response. The chain enforces the key's limits. Above the key's approval amount the owner is asked first and this waits for their answer. Set max to cap what you'll pay.",
      inputSchema: {
        url: z.string().url().describe('The Swipe link to pay, or the URL to fetch'),
        method: z.string().optional().describe('HTTP method, GET by default'),
        body: z.string().optional().describe('Request body, sent as JSON'),
        max: z
          .string()
          .regex(/^\d+(\.\d{1,2})?$/)
          .optional()
          .describe('Never pay more than this many dollars, e.g. "0.10"'),
        amount: z
          .string()
          .regex(/^\d+(\.\d{1,7})?$/)
          .optional()
          .describe('How much to pay, only for a payment link that lets the payer choose'),
        name: z.string().max(60).optional().describe('Who is paying, for a payment link that asks'),
        via: z
          .enum(['x402', 'mpp'])
          .optional()
          .describe('Pay with this protocol when the URL offers both; x402 by default'),
      },
    },
    async ({ url, method, body, max, amount, name, via }) => {
      const log: string[] = []
      try {
        const res = await pay({
          url,
          secret: o.secret,
          api: o.api,
          method: method ?? (body ? 'POST' : 'GET'),
          body,
          headers: body ? { 'content-type': 'application/json' } : undefined,
          max,
          amount,
          name,
          via,
          waitMs: o.waitMs,
          log: (s) => log.push(s),
        })
        const summary = {
          status: res.status,
          paid: res.paid
            ? {
                amount: usd(BigInt(res.paid.amount_units)),
                asset: res.paid.asset,
                to: res.paid.to,
                transaction: res.paid.tx ? txUrl(res.paid.tx) : null,
                owner_approved: res.approved ?? false,
                via: res.via ?? null,
              }
            : null,
          body: res.body.length > 8000 ? `${res.body.slice(0, 8000)}…` : res.body,
        }
        return {
          isError: res.status >= 400,
          content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
        }
      } catch (err) {
        const why =
          err instanceof PayRefused ? err.message : `Could not pay: ${(err as Error).message}`
        return { isError: true, content: [{ type: 'text', text: [...log, why].join('\n') }] }
      }
    },
  )

  return server
}
