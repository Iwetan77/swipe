import type { Metadata } from 'next'
import '../invoices.css'
import { InvoicePage } from './invoice'

export const metadata: Metadata = { title: 'Invoice' }

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <InvoicePage id={id} />
}
