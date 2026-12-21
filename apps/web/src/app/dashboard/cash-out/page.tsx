import type { Metadata } from 'next'
import { CashOutPage } from './cash-out'
import './cash-out.css'

export const metadata: Metadata = { title: 'Cash out' }

export default function Page() {
  return <CashOutPage />
}
