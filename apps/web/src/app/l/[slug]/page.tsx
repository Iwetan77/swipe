import { defaultNetwork } from '@swipe/chain/browser'
import type { Metadata } from 'next'
import { cache } from 'react'
import type { PublicLink } from '@/lib/api'
import { dollars, sign } from '@/lib/format'
import { apiUrlFor, asNetwork } from '@/lib/server'
import { PayLink } from './pay-link'

type Props = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ network?: string; from?: string }>
}

/** The link, read on the server so a chat app's preview names the business and the price. */
const read = cache(async (slug: string, network: string | undefined) => {
  const api = apiUrlFor(asNetwork(network) ?? 'testnet') ?? apiUrlFor(defaultNetwork)
  try {
    const res = await fetch(`${api}/v1/l/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    return res.ok ? ((await res.json()) as PublicLink) : null
  } catch {
    // Not reachable just now: the page asks again from the browser.
    return null
  }
})

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const link = await read((await params).slug, (await searchParams).network)
  if (!link) return { title: 'Pay' }
  const price = link.amount ? ` · ${sign(link.asset)}${dollars(link.amount)}` : ''
  const title = `${link.title}${price}`
  const description = link.note ?? `Pay ${link.business.name}. Just swipe it.`
  return {
    title: `Pay ${link.business.name}`,
    description,
    openGraph: { title: `${title} · ${link.business.name}`, description },
    // One business's own page: found by its link, not by searching.
    robots: { index: false },
  }
}

export default async function Page({ params, searchParams }: Props) {
  const { slug } = await params
  const { network, from } = await searchParams
  return <PayLink slug={slug} first={await read(slug, network)} overApp={from === 'app'} />
}
