import type { Metadata } from 'next'
import { shareAs } from '@/lib/share'
import { WalletPage } from './wallet'

type Props = { searchParams: Promise<{ to?: string; network?: string }> }

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { to, network } = await searchParams
  if (!to) return { title: 'Your money' }
  // Someone's own link, sent to whoever owes them.
  return {
    title: 'Send money',
    ...shareAs('to', 'me', network, {
      title: 'Send me money on Swipe',
      description: 'Tap, type how much, then just swipe it.',
    }),
    robots: { index: false },
  }
}

export default function Page() {
  return <WalletPage />
}
