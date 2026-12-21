import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Invoices } from './invoices'
import './invoices.css'

export const metadata: Metadata = { title: 'Invoices' }

export default function InvoicesPage() {
  return (
    <Suspense>
      <Invoices />
    </Suspense>
  )
}
