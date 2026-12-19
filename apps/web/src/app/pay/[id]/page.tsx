import type { Metadata } from 'next'
import { Checkout } from './checkout'

export const metadata: Metadata = { title: 'Pay' }

export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <Checkout id={id} />
}
