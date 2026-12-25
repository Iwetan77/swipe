import type { Metadata } from 'next'
import { cache } from 'react'
import type { PublicLink } from '@/lib/api'
import { dollars, each, sign } from '@/lib/format'
import { readPublic } from '@/lib/read-public'
import { shareAs } from '@/lib/share'
import { PayLink } from './pay-link'

type Props = {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ network?: string; from?: string }>
}

/** The link, read on the server so a chat app's preview names the business and the price. */
const read = cache((slug: string, network: string | undefined) =>
  readPublic<PublicLink>(`/v1/l/${encodeURIComponent(slug)}`, network),
)

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug } = await params
  const { network } = await searchParams
  const link = await read(slug, network)
  if (!link) return { title: 'Pay' }
  const price = link.amount
    ? ` · ${sign(link.asset)}${dollars(link.amount)}${link.every ? ` ${each(link.every)}` : ''}`
    : ''
  return {
    title: `Pay ${link.business.name}`,
    ...shareAs('l', slug, network, {
      title: `${link.title}${price}`,
      description: `${link.note ?? `From ${link.business.name}.`} Tap, then just swipe it.`,
    }),
    // One business's own page: found by its link, not by searching.
    robots: { index: false },
  }
}

export default async function Page({ params, searchParams }: Props) {
  const { slug } = await params
  const { network, from } = await searchParams
  return <PayLink slug={slug} first={await read(slug, network)} overApp={from === 'app'} />
}
