import { defaultNetwork } from '@swipe/chain/browser'
import type { Metadata } from 'next'
import { cache } from 'react'
import type { CheckoutView } from '@/lib/api'
import { wearScript } from '@/lib/look'
import { apiUrlFor, asNetwork } from '@/lib/server'
import { Checkout } from './checkout'

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ network?: string; from?: string }>
}

/** Read on the server, so the page arrives with the price and the app's look already on it. */
const read = cache(async (id: string, network: string | undefined) => {
  const api = apiUrlFor(asNetwork(network) ?? 'testnet') ?? apiUrlFor(defaultNetwork)
  try {
    const res = await fetch(`${api}/v1/checkout/${encodeURIComponent(id)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    return res.ok ? ((await res.json()) as CheckoutView) : null
  } catch {
    // Not reachable just now: the page asks again from the browser.
    return null
  }
})

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const view = await read((await params).id, (await searchParams).network)
  return {
    title: view ? `Pay ${view.business.name}` : 'Pay',
    // One customer's own payment: found by its link, not by searching.
    robots: { index: false },
  }
}

export default async function PayPage({ params, searchParams }: Props) {
  const { id } = await params
  const { network, from } = await searchParams
  const first = await read(id, network)
  const theme = first?.appearance?.theme
  return (
    <>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: one of two fixed lines, never input */}
      {theme ? <script dangerouslySetInnerHTML={{ __html: wearScript(theme) }} /> : null}
      <Checkout id={id} first={first} overApp={from === 'app'} />
    </>
  )
}
