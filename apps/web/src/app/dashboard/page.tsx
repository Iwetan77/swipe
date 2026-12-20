import type { Metadata } from 'next'
import { Overview } from './overview'

export const metadata: Metadata = { title: 'Today' }

export default function TodayPage() {
  return <Overview />
}
