import { Keypair } from '@stellar/stellar-sdk'
import {
  checkKeyPayment,
  NULL_ACCOUNT,
  network,
  smartAccountX402Signer,
  x402Network,
} from '@swipe/chain'
import { toBaseUnits } from '@swipe/sdk'
import { x402Client, x402HTTPClient } from '@x402/core/client'
import type { PaymentRequirements } from '@x402/core/types'
import { decodePaymentResponseHeader } from '@x402/fetch'
import { ExactStellarScheme } from '@x402/stellar/exact/client'
import { Challenge, Credential, Receipt } from 'mppx'
import { payLink, swipeLink } from './link.js'

/** What Swipe knows about a key, from its public half. */
export interface KeyInfo {
  public_key: string
  name: string
  kind: 'staff' | 'agent' | 'card'
  business: string
  account: string
  rule_id: number
  asset: 'USDC' | 'EURC'
  token: string
  /** Where this Swipe's payment links live. Missing on an older server. */
  web_url?: string
}

export interface PayResult {
  status: number
  body: string
  /** What was paid, when the endpoint asked for payment. */
  paid?: { amount_units: string; asset: string; to: string; tx: string | null }
  /** Whether the owner had to approve it first. */
  approved?: boolean
  /** Which protocol paid: x402, or MPP (the Machine Payments Protocol). */
  via?: 'x402' | 'mpp' | 'swipe'
}

export class PayRefused extends Error {}

export const units = (u: string) => {
  const n = BigInt(u)
  const cents = (n + 50_000n) / 100_000n
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`
}

/** Base units to their exact decimal ("5000000" → "0.5"): an approval is for the exact amount. */
const exact = (u: string) => {
  const n = BigInt(u)
  const frac = (n % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '')
  return `${n / 10_000_000n}${frac ? `.${frac}` : ''}`
}

export async function api<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base.replace(/\/$/, '')}${path}`, init)
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null
  if (!res.ok) throw new PayRefused(json?.error?.message ?? `Swipe API: HTTP ${res.status}`)
  return json as T
}

/** Look a key up by its public half: which account it spends from, through which rule. */
export function keyInfo(api_: string, secret: string) {
  const publicKey = Keypair.fromSecret(secret).publicKey()
  return api<KeyInfo>(api_, `/v1/key_info/${publicKey}`)
}

/**
 * Ask the business owner to approve one payment, signed by the key so nobody else can ask in its
 * name, and wait for the answer. The approval is then on-chain, for this payee and amount only.
 */
export async function askOwner(
  o: { api: string; secret: string; log: (s: string) => void; waitMs: number },
  r: { amount: string; payTo: string },
  note: string,
): Promise<void> {
  const holder = Keypair.fromSecret(o.secret)
  const amount = exact(r.amount)
  const signedAt = Date.now()
  const message = `swipe:approval:${holder.publicKey()}:${r.payTo}:${amount}:${signedAt}`
  const ask = await api<{ id: string }>(o.api, '/v1/key_requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      public_key: holder.publicKey(),
      to: r.payTo,
      amount,
      note: note.slice(0, 140),
      signed_at: signedAt,
      signature: Buffer.from(holder.sign(Buffer.from(message))).toString('base64'),
    }),
  })
  o.log(`Asked the owner to approve $${units(r.amount)}. Waiting for their swipe…`)
  const until = Date.now() + o.waitMs
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 3000))
    const now = await api<{ status: string }>(o.api, `/v1/key_requests/${ask.id}`)
    if (now.status === 'approved') {
      o.log('Approved.')
      return
    }
    if (now.status === 'declined') throw new PayRefused('The owner declined this payment.')
  }
  throw new PayRefused('No answer from the owner yet. Run it again once they approve.')
}

/**
 * Pay a URL from a business account through a Swipe key. A Swipe checkout, invoice or payment link
 * is paid as a person would pay it; anything else is fetched, and paid with x402 or MPP. Before
 * paying, the chain is asked (a signed simulation) whether the key's rules allow it; a payment
 * above the key's approval threshold is sent to the owner to approve first.
 */
export async function pay(o: {
  url: string
  secret: string
  api: string
  method?: string
  body?: string
  headers?: Record<string, string>
  /** Never pay more than this, in dollars or euros, whatever the endpoint asks. */
  max?: string
  /** On a Swipe link with no price: how much to pay. */
  amount?: string
  /** On a Swipe link that asks who is paying; the key's name and business if left out. */
  name?: string
  /** Pay with this protocol only. By default x402 when offered, else MPP. */
  via?: 'x402' | 'mpp'
  waitMs?: number
  log?: (s: string) => void
}): Promise<PayResult> {
  const log = o.log ?? (() => {})
  const key = await keyInfo(o.api, o.secret)
  const link = swipeLink(o.url, key.web_url ?? o.api)
  if (link) return payLink({ ...o, link, key, log })
  const init: RequestInit = { method: o.method ?? 'GET', headers: o.headers, body: o.body }

  const first = await fetch(o.url, init)
  if (first.status !== 402) return { status: first.status, body: await first.text() }

  const scheme = new ExactStellarScheme(
    smartAccountX402Signer({ account: key.account, ruleId: key.rule_id, secret: o.secret }),
    { url: network.rpcUrl },
  )
  const client = new x402Client().register(x402Network, scheme)
  const http = new x402HTTPClient(client)
  const firstBody = await first.json().catch(() => undefined)

  // What the endpoint offers: an x402 `exact` payment, an MPP `stellar` charge, or both.
  let x402Asked: ReturnType<typeof http.getPaymentRequiredResponse> | undefined
  let x402Offer: PaymentRequirements | undefined
  try {
    x402Asked = http.getPaymentRequiredResponse((h) => first.headers.get(h), firstBody)
    x402Offer = x402Asked.accepts.find(
      (a) => a.scheme === 'exact' && a.network === x402Network && a.asset === key.token,
    )
  } catch {}
  let mppOffer: ReturnType<typeof Challenge.fromResponseList>[number] | undefined
  try {
    mppOffer = Challenge.fromResponseList(first).find((c) => {
      const req = c.request as { currency?: string; methodDetails?: { network?: string } }
      return (
        c.method === 'stellar' &&
        c.intent === 'charge' &&
        req.currency === key.token &&
        req.methodDetails?.network === x402Network
      )
    })
  } catch {}
  const pick = (want: 'x402' | 'mpp' | undefined): 'x402' | 'mpp' | null => {
    if (want === 'mpp') return mppOffer ? 'mpp' : null
    if (want === 'x402') return x402Offer ? 'x402' : null
    return x402Offer ? 'x402' : mppOffer ? 'mpp' : null
  }
  const via = pick(o.via)
  if (!via) {
    const over = o.via ? ` over ${o.via === 'mpp' ? 'MPP' : 'x402'}` : ''
    throw new PayRefused(
      `The endpoint doesn't take ${key.asset} on ${x402Network}${over}; this key pays only in ${key.asset}.`,
    )
  }
  const mr = mppOffer?.request as { amount: string; recipient: string } | undefined
  const r: PaymentRequirements =
    via === 'x402' && x402Offer
      ? x402Offer
      : {
          scheme: 'exact',
          network: x402Network,
          asset: key.token,
          amount: mr?.amount ?? '0',
          payTo: mr?.recipient ?? '',
          maxTimeoutSeconds: 300,
          extra: { areFeesSponsored: true },
        }
  log(
    `${o.url} costs $${units(r.amount)} ${key.asset}, paid to ${r.payTo} (${via === 'mpp' ? 'MPP' : 'x402'})`,
  )
  if (o.max !== undefined && BigInt(r.amount) > toBaseUnits(o.max))
    throw new PayRefused(`It costs more than your --max of ${o.max}.`)

  const payment = {
    account: key.account,
    ruleId: key.rule_id,
    secret: o.secret,
    token: key.token,
    to: r.payTo,
    amount: BigInt(r.amount),
  }
  let reason = await checkKeyPayment(payment, NULL_ACCOUNT)
  let approved = false
  if (reason === "needs the owner's approval") {
    await askOwner(
      { api: o.api, secret: o.secret, log, waitMs: o.waitMs ?? 10 * 60_000 },
      r,
      `${init.method} ${o.url}`,
    )
    approved = true
    reason = await checkKeyPayment(payment, NULL_ACCOUNT)
  }
  if (reason) throw new PayRefused(`The chain refuses this payment: ${reason}.`)

  if (via === 'mpp' && mppOffer) {
    // MPP, `stellar` charge, sponsored pull mode: the same signed transfer, as a credential.
    const signed = await scheme.createPaymentPayload(2, r)
    const credential = Credential.serialize({
      challenge: mppOffer,
      payload: { type: 'transaction', transaction: signed.payload.transaction as string },
      source: `did:pkh:${x402Network}:${key.account}`,
    })
    const headers = new Headers(init.headers)
    headers.set('authorization', credential)
    const paid = await fetch(o.url, { ...init, headers })
    if (paid.status === 402) {
      const why = (await paid.json().catch(() => null)) as {
        detail?: string
        title?: string
      } | null
      throw new PayRefused(
        `The endpoint did not accept the payment: ${why?.detail ?? why?.title ?? 'no reason given'}.`,
      )
    }
    let tx: string | null = null
    try {
      tx = Receipt.fromResponse(paid).reference
    } catch {}
    return {
      status: paid.status,
      body: await paid.text(),
      paid: { amount_units: r.amount, asset: key.asset, to: r.payTo, tx },
      approved,
      via: 'mpp',
    }
  }

  if (!x402Asked) throw new PayRefused('The endpoint did not say how to pay it.')
  // Signed once, from the offer checked above. Asking again could bring back a higher price.
  // The library stops at a dollar unless told otherwise. This key's limits are on the chain, so
  // here its cap is the price just checked, and only in the key's own currency.
  client.setSpendControls({
    allowedAssets: [{ network: x402Network, asset: key.token, maxAmountPerPayment: r.amount }],
  })
  const payload = await http.createPaymentPayload({ ...x402Asked, accepts: [r] })
  const headers = new Headers(init.headers)
  for (const [name, value] of Object.entries(http.encodePaymentSignatureHeader(payload)))
    headers.set(name, value)
  const paid = await fetch(o.url, { ...init, headers })
  if (paid.status === 402) {
    // Paid but still refused: the endpoint (or its facilitator) says why in the 402 itself.
    const again = http.getPaymentRequiredResponse(
      (h) => paid.headers.get(h),
      await paid.json().catch(() => undefined),
    )
    throw new PayRefused(
      `The endpoint did not accept the payment: ${again.error ?? 'no reason given'}.`,
    )
  }
  const header = paid.headers.get('PAYMENT-RESPONSE') ?? paid.headers.get('X-PAYMENT-RESPONSE')
  const settle = header ? decodePaymentResponseHeader(header) : null
  return {
    status: paid.status,
    body: await paid.text(),
    paid: {
      amount_units: r.amount,
      asset: key.asset,
      to: r.payTo,
      tx: settle?.transaction ?? null,
    },
    approved,
    via: 'x402',
  }
}
