import type { Metadata } from 'next'

/** What a chat app shows for a pay link: its own ticket, and words that read as a request. */
export function shareAs(
  kind: 'pay' | 'l' | 'p' | 'to' | 'receipt',
  id: string,
  network: string | undefined,
  words: { title: string; description: string },
): Metadata {
  const url = `/card/${kind}/${encodeURIComponent(id)}${network ? `?network=${encodeURIComponent(network)}` : ''}`
  const { title, description } = words
  const images = [{ url, width: 1200, height: 630, alt: `A Swipe ticket. ${title}` }]
  return {
    openGraph: { siteName: 'Swipe', type: 'website', title, description, images },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}
