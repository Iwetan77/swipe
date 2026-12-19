import type { Metadata } from 'next'
import { Dashboard } from './dashboard'

export const metadata: Metadata = { title: 'Payments' }

export default function DashboardPage() {
  return <Dashboard />
}
