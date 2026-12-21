import type { Metadata } from 'next'
import { BringIn } from './bring-in'
import '../cash-out/cash-out.css'
import './bring-in.css'

export const metadata: Metadata = { title: 'Bring in USDC' }

export default function Page() {
  return <BringIn />
}
