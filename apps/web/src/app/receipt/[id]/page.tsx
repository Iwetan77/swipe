import type { Metadata } from 'next'
import { cache } from 'react'
import type { CheckoutView } from '@/lib/api'
import { dollars, sign } from '@/lib/format'
import { wearScript } from '@/lib/look'
import { readPublic } from '@/lib/read-public'
import { shareAs } from '@/lib/share'
import { ReceiptPage } from './receipt-page'

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ network?: string }>
}

const read = cache((id: string, network: string | undefined) =>
  readPublic<CheckoutView>(`/v1/checkout/${encodeURIComponent(id)}`, network),
)

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params
  const { network } = await searchParams
  const view = await read(id, network)
  if (view?.status !== 'paid') return { title: 'Receipt', robots: { index: false } }
  const amount = `${sign(view.asset)}${dollars(view.amount)}`
  return {
    title: `Receipt from ${view.business.name}`,
    ...shareAs('receipt', id, network, {
      title: `Receipt · ${amount} to ${view.business.name}`,
      description: `${view.description ? `For ${view.description}. ` : ''}Paid, with the proof.`,
    }),
    // Between two people: found by its link, not by searching.
    robots: { index: false },
  }
}

export default async function Page({ params, searchParams }: Props) {
  const { id } = await params
  const first = await read(id, (await searchParams).network)
  const theme = first?.appearance?.theme
  return (
    <>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: one of two fixed lines, never input */}
      {theme ? <script dangerouslySetInnerHTML={{ __html: wearScript(theme) }} /> : null}
      <ReceiptPage id={id} first={first} />
    </>
  )
}
