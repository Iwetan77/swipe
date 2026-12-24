import type { Metadata } from 'next'
import { ShopSend } from './send'

export const metadata: Metadata = { title: 'Move money out' }

export default function Page() {
  return <ShopSend />
}
