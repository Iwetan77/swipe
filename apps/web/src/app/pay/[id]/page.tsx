import type { Metadata } from 'next'
import { cache } from 'react'
import type { CheckoutView } from '@/lib/api'
import { dollars, sign } from '@/lib/format'
import { wearScript } from '@/lib/look'
import { readPublic } from '@/lib/read-public'
import { shareAs } from '@/lib/share'
import { Checkout } from './checkout'

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ network?: string; from?: string }>
}

/** Read on the server, so the page arrives with the price and the app's look already on it. */
const read = cache((id: string, network: string | undefined) =>
  readPublic<CheckoutView>(`/v1/checkout/${encodeURIComponent(id)}`, network),
)

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params
  const { network } = await searchParams
  const view = await read(id, network)
  if (!view) return { title: 'Pay', robots: { index: false } }
  const amount = `${sign(view.asset)}${dollars(view.amount)}`
  return {
    title: `Pay ${view.business.name}`,
    ...shareAs('pay', id, network, {
      title:
        view.status === 'paid'
          ? `${amount} paid to ${view.business.name}`
          : `${view.business.name} · ${amount}`,
      description: `${view.description ? `For ${view.description}. ` : ''}${view.status === 'paid' ? 'All done.' : 'Tap, then just swipe it.'}`,
    }),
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
