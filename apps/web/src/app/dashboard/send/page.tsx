import type { Metadata } from 'next'
import { ShopSend } from './send'

export const metadata: Metadata = { title: 'Send money' }

export default function Page() {
  return <ShopSend />
}
