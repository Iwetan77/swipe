import { checkKeyPayment, NULL_ACCOUNT, signKeyPayment } from '@swipe/chain'
import { toBaseUnits } from '@swipe/sdk'
import { api, askOwner, type KeyInfo, PayRefused, type PayResult, units } from './pay.js'

/*
 * Paying a business's ordinary Swipe link with a key: a checkout an app opened, an invoice, a
 * payment link, or one someone sent on. The same address a person would open and swipe on.
 */

export type SwipeLink = { kind: 'pay' | 'l' | 'p'; id: string }

/** The Swipe link in a URL, when it is one of this Swipe's own and not just shaped like one. */
export function swipeLink(url: string, web: string): SwipeLink | null {
  let at: URL
  try {
    at = new URL(url)
    if (at.origin !== new URL(web).origin) return null
  } catch {
    return null
  }
  const [, kind, id] = /^\/(pay|l|p)\/([\w-]+)\/?$/.exec(at.pathname) ?? []
  return kind && id ? { kind: kind as SwipeLink['kind'], id } : null
}

interface Checkout {
  id: string
  status: 'requires_payment' | 'paid' | 'expired' | 'canceled'
  amount: string
  amount_units: string
  asset: 'USDC' | 'EURC'
  token: string
  description: string | null
  pay_to: string
  paid_tx: string | null
  success_url: string | null
  business: { name: string; account: string }
}

const cash = (asset: string, u: string) => `${asset === 'EURC' ? '€' : '$'}${units(u)}`

/** The checkout behind a link. A payment link opens a new one, as it does for every customer. */
async function checkoutOf(o: {
  api: string
  link: SwipeLink
  key: KeyInfo
  amount?: string
  name?: string
  max?: string
}): Promise<string> {
  const { kind, id } = o.link
  if (kind === 'pay') return id
  if (kind === 'p') return (await api<{ checkout: string }>(o.api, `/v1/pay_links/${id}`)).checkout
  const link = await api<{
    title: string
    amount: string | null
    asset: string
    business: { name: string }
  }>(o.api, `/v1/l/${id}`)
  if (link.asset !== o.key.asset)
    throw new PayRefused(`This is paid in ${link.asset}; this key pays only in ${o.key.asset}.`)
  if (!link.amount && !o.amount)
    throw new PayRefused(`${link.business.name} lets you choose how much. Say it with an amount.`)
  if (link.amount && o.amount && toBaseUnits(link.amount) !== toBaseUnits(o.amount))
    throw new PayRefused(`This costs ${link.amount} ${link.asset}, not ${o.amount}.`)
  if (o.max !== undefined && toBaseUnits(link.amount ?? o.amount ?? '0') > toBaseUnits(o.max))
    throw new PayRefused(`It costs more than your --max of ${o.max}.`)
  const opened = await api<{ checkout: string }>(o.api, `/v1/l/${id}/pay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      ...(link.amount ? {} : { amount: o.amount }),
      name: (o.name ?? `${o.key.name}, ${o.key.business}`).slice(0, 60),
    }),
  })
  return opened.checkout
}

/** Pay it, and wait until Swipe has seen the money land. */
export async function payLink(o: {
  url: string
  link: SwipeLink
  key: KeyInfo
  secret: string
  api: string
  max?: string
  amount?: string
  name?: string
  waitMs?: number
  log: (s: string) => void
}): Promise<PayResult> {
  const { key, log } = o
  const id = await checkoutOf(o)
  const web = new URL(o.url).origin
  const read = () => api<Checkout>(o.api, `/v1/checkout/${id}`)
  const view = await read()
  if (view.status === 'paid') throw new PayRefused('This is already paid.')
  if (view.status !== 'requires_payment')
    throw new PayRefused(`This charge has closed. Ask ${view.business.name} for a new one.`)
  if (view.token !== key.token)
    throw new PayRefused(`This is paid in ${view.asset}; this key pays only in ${key.asset}.`)
  if (view.business.account === key.account)
    throw new PayRefused('This link pays the business this key belongs to.')
  const cost = cash(view.asset, view.amount_units)
  log(`${view.business.name} asks ${cost}${view.description ? ` for ${view.description}` : ''}`)
  if (o.max !== undefined && BigInt(view.amount_units) > toBaseUnits(o.max))
    throw new PayRefused(`It costs more than your --max of ${o.max}.`)

  const payment = {
    account: key.account,
    ruleId: key.rule_id,
    secret: o.secret,
    token: view.token,
    // The business's account with this invoice's number inside, so the payment finds its charge.
    to: view.pay_to,
    amount: BigInt(view.amount_units),
  }
  let reason = await checkKeyPayment(payment, NULL_ACCOUNT)
  let approved = false
  if (reason === "needs the owner's approval") {
    await askOwner(
      { api: o.api, secret: o.secret, log, waitMs: o.waitMs ?? 10 * 60_000 },
      { amount: view.amount_units, payTo: view.business.account },
      `${view.business.name}${view.description ? `: ${view.description}` : ''}`,
    )
    approved = true
    // Someone else may have paid it, or it may have closed, while the owner decided.
    if ((await read()).status !== 'requires_payment')
      throw new PayRefused('This was paid or closed while the owner decided. Nothing was sent.')
    reason = await checkKeyPayment(payment, NULL_ACCOUNT)
  }
  if (reason) throw new PayRefused(`The chain refuses this payment: ${reason}.`)

  const signed = await signKeyPayment(payment, NULL_ACCOUNT)
  let tx: string | null = null
  let lost: unknown = null
  try {
    const sent = await api<{ hash: string }>(o.api, '/v1/relay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        func: signed.func.toXdr('base64'),
        auth: signed.auth.map((a) => a.toXdr('base64')),
      }),
    })
    tx = sent.hash
  } catch (err) {
    // It may have gone through all the same, so look before saying it didn't.
    lost = err
  }
  let now = view
  for (let i = 0; i < (lost ? 10 : 40) && now.status !== 'paid'; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    now = await read().catch(() => now)
  }
  if (now.status !== 'paid') {
    if (lost instanceof PayRefused) throw lost
    if (lost)
      throw new PayRefused(
        `The connection dropped and the payment may still land. Look at ${web}/pay/${id} before you pay again.`,
      )
    log('Sent. Swipe has not seen it land yet; look at the link again before paying twice.')
  }
  return {
    status: now.status === 'paid' ? 200 : 202,
    body: JSON.stringify(
      {
        paid: now.status === 'paid',
        to: view.business.name,
        amount: view.amount,
        asset: view.asset,
        for: view.description,
        payment: id,
        receipt: `${web}/receipt/${id}`,
        ...(now.success_url ? { next: now.success_url } : {}),
      },
      null,
      2,
    ),
    paid: {
      amount_units: view.amount_units,
      asset: view.asset,
      to: view.business.account,
      tx: now.paid_tx ?? tx,
    },
    approved,
    via: 'swipe',
  }
}
