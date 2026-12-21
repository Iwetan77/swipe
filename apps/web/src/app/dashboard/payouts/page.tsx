import type { Metadata } from 'next'
import { Payouts } from './payouts'
import './payouts.css'

export const metadata: Metadata = { title: 'Payouts' }

export default function PayoutsPage() {
  return <Payouts />
}
