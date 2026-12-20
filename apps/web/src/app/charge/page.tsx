import type { Metadata } from 'next'
import { Charge } from './charge'

export const metadata: Metadata = { title: 'Charge' }

export default function ChargePage() {
  return <Charge />
}
