import type { Metadata } from 'next'
import { Suspense } from 'react'
import '../keys.css'
import { NewKey } from './new-key'

export const metadata: Metadata = { title: 'New key' }

export default function NewKeyPage() {
  return (
    <Suspense>
      <NewKey />
    </Suspense>
  )
}
