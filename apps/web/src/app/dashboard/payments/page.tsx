import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Payments } from './payments'

export const metadata: Metadata = { title: 'Payments' }

export default function PaymentsPage() {
  return (
    <Suspense>
      <Payments />
    </Suspense>
  )
}
