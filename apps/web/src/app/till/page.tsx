import type { Metadata } from 'next'
import { Till } from './till'

export const metadata: Metadata = { title: 'Till' }

export default function TillPage() {
  return <Till />
}
