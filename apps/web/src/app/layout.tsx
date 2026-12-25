import type { Metadata, Viewport } from 'next'
import { Bricolage_Grotesque, Instrument_Sans, JetBrains_Mono } from 'next/font/google'
import '@swipe/ui/odometer.css'
import './globals.css'
import { LOOK_SCRIPT } from '@/lib/look'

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
  // On a phone's home screen it is Swipe, whichever page it was added from, and opens on that page.
  applicationName: 'Swipe',
  appleWebApp: { title: 'Swipe', capable: true, statusBarStyle: 'default' },
  manifest: '/swipe.webmanifest',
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
    // The script below may set the look before React arrives, so the two can differ here.
    <html
      lang="en"
      className={`${display.variable} ${text.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <body>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own words, run before the first paint so a dark page never flashes light */}
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
        {children}
      </body>
    </html>
  )
}
