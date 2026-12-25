import type { Metadata } from 'next'
import { Shell } from '@/components/shell'
import './shop.css'

// Added to a home screen from any of these pages, it opens on Today.
export const metadata: Metadata = { manifest: '/business.webmanifest' }

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>
}
