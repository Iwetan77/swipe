import type { Metadata } from 'next'
import '../invoices.css'
import { NewInvoice } from './new-invoice'

export const metadata: Metadata = { title: 'New invoice' }

export default function NewInvoicePage() {
  return <NewInvoice />
}
