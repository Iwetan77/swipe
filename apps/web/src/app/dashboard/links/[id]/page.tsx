import type { Metadata } from 'next'
import '../../invoices/invoices.css'
import '../links.css'
import { LinkPage } from './link'

export const metadata: Metadata = { title: 'Payment link' }

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <LinkPage id={id} />
}
