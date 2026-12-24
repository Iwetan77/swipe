import type { Metadata, Viewport } from 'next'
import { Bricolage_Grotesque, Instrument_Sans, JetBrains_Mono } from 'next/font/google'
import '@swipe/ui/odometer.css'
import './globals.css'

// Bricolage for the voice (names, amounts, headings); Instrument Sans for everything you read.
const display = Bricolage_Grotesque({
  subsets: ['latin'],
  axes: ['opsz', 'wdth'],
  variable: '--font-display',
  display: 'swap',
})

const text = Instrument_Sans({
  subsets: ['latin'],
  variable: '--font-text',
  display: 'swap',
})

const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
})

export const metadata: Metadata = {
  metadataBase: new URL(process.env.WEB_URL || 'http://localhost:3000'),
  title: { default: 'Swipe', template: '%s · Swipe' },
  description: 'Get paid in dollars on Stellar. Just swipe it.',
  openGraph: { siteName: 'Swipe', type: 'website' },
  twitter: { card: 'summary_large_image' },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#fff1de',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
