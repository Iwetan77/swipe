import { readFileSync } from 'node:fs'
import type { Deployments } from './deployments.js'
import { writeWhole } from './write-whole.js'

/*
 * The README's "On the chain" section, written from DEPLOYMENTS.json between two markers. The
 * gates rewrite it whenever they record something new, and `verify:onchain` fails if the two
 * disagree, so the README never points at a transaction nobody checked.
 */

const START = '<!-- proof:start (written by the gates from DEPLOYMENTS.json) -->'
const END = '<!-- proof:end -->'
const EXPLORER = 'https://stellar.expert/explorer/testnet'

const CONTRACTS: [key: string, name: string, what: string][] = [
  ['invoiceRegistry', 'Invoice registry', 'an invoice is paid once, for the exact amount'],
  ['spendPolicy', 'Spend policy', 'what each staff, agent or card key may spend'],
  ['payoutBatch', 'Payout batch', 'many payments in one call, with a result for each line'],
]

/** What a judge would want to see, in the order the product works. Refusals are marked. */
const PROOFS: [kind: 'transactions' | 'rejections', key: string, claim: string][] = [
  ['transactions', 'sponsoredPay', 'A passkey account holding zero XLM pays an invoice'],
  ['transactions', 'webCheckoutPay', 'A customer swipes to pay a charge in the browser'],
  ['transactions', 'acceptPlainTransfer', 'Any wallet pays by plain transfer, and it settles'],
  [
    'transactions',
    'moveNairaPaid',
    'A customer pays in naira (practice bank side), the shop gets USDC',
  ],
  ['transactions', 'moveTopup', 'Money added from another coin (practice coin side) lands as USDC'],
  ['transactions', 'moveSend', 'An owner sends money to someone else, with no fee'],
  ['transactions', 'moveInvoicePaid', 'Someone else pays an invoice through a 24-hour link'],
  ['transactions', 'controlInsideLimit', 'A staff key pays inside its daily limit'],
  ['rejections', 'controlOverLimit', 'The same key goes over its limit'],
  ['rejections', 'controlPayeeNotAllowed', 'A key pays someone who is not on its list'],
  ['transactions', 'controlFreeze', 'The owner freezes the key'],
  ['rejections', 'controlFrozen', "The frozen key's next payment"],
  ['rejections', 'controlExpired', "An expired key's payment"],
  ['transactions', 'agentX402Pay', 'An agent pays for an API route over x402'],
  ['transactions', 'agentMcpPay', "An AI client pays through Swipe's MCP server"],
  ['transactions', 'mppAgentPay', 'An agent pays over MPP'],
  ['transactions', 'movePayoutBatch', 'One signature pays a batch: one line paid, one refused'],
]

function section(d: Deployments): string {
  const contracts = CONTRACTS.flatMap(([key, name, what]) => {
    const c = d.contracts[key]
    return c ? [`- **${name}**: ${what}. [\`${c.id}\`](${EXPLORER}/contract/${c.id})`] : []
  })
  const proofs = PROOFS.flatMap(([kind, key, claim]) => {
    const t = d[kind][key]
    if (!t?.hash) return []
    const refused = kind === 'rejections' ? ` **Refused**: ${d.rejections[key]?.reason}.` : ''
    return [`- ${claim}.${refused} [\`${t.hash.slice(0, 12)}…\`](${EXPLORER}/tx/${t.hash})`]
  })
  return [START, '', ...contracts, '', 'Transactions:', '', ...proofs, '', END].join('\n')
}

function split(readme: string) {
  const a = readme.indexOf(START)
  const b = readme.indexOf(END)
  if (a < 0 || b < a) throw new Error('README.md has lost its proof markers')
  return {
    before: readme.slice(0, a),
    now: readme.slice(a, b + END.length),
    after: readme.slice(b + END.length),
  }
}

export function writeReadmeProof(d: Deployments) {
  const { before, after } = split(readFileSync('README.md', 'utf8'))
  writeWhole('README.md', before + section(d) + after)
}

export const readmeProofIsCurrent = (d: Deployments) =>
  split(readFileSync('README.md', 'utf8')).now === section(d)
