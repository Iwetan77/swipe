import type { Metadata } from 'next'
import { PayForSomeone } from './pay-for-someone'

export const metadata: Metadata = { title: 'Pay for someone' }

export default async function Page({ params }: { params: Promise<{ link: string }> }) {
  const { link } = await params
  return <PayForSomeone link={link} />
}
