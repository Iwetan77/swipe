import type { Metadata } from 'next'
import { WalletPage } from './wallet'

export const metadata: Metadata = { title: 'Your money' }

export default function Page() {
  return <WalletPage />
}
