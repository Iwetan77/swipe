import type { Metadata } from 'next'
import { NewPayout } from './new-payout'
import '../payouts.css'

export const metadata: Metadata = { title: 'New payout' }

export default function NewPayoutPage() {
  return <NewPayout />
}
