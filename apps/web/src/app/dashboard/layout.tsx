import '@swipe/ui/lib/odometer.css'
import { Shell } from '@/components/shell'
import './shop.css'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>
}
