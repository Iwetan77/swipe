import type { Metadata } from 'next'
import type { PayLinkView } from '@/lib/api'
import { dollars, sign } from '@/lib/format'
import { readPublic } from '@/lib/read-public'
import { shareAs } from '@/lib/share'
import { PayForSomeone } from './pay-for-someone'

type Props = {
  params: Promise<{ link: string }>
  searchParams: Promise<{ network?: string }>
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { link } = await params
  const { network } = await searchParams
  const view = await readPublic<PayLinkView>(`/v1/pay_links/${encodeURIComponent(link)}`, network)
  if (!view) return { title: 'Pay for someone', robots: { index: false } }
  return {
    title: 'Pay for someone',
    ...shareAs('p', link, network, {
      title: `${view.from_name} asked you to pay ${sign(view.asset)}${dollars(view.amount)}`,
      description: `${view.note ? `“${view.note}” ` : ''}To ${view.business.name}. Tap, then just swipe it.`,
    }),
    // Meant for one person: found by its link, not by searching.
    robots: { index: false },
  }
}

export default async function Page({ params }: Props) {
  const { link } = await params
  return <PayForSomeone link={link} />
}
