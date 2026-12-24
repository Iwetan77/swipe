import { Icon } from '@swipe/ui'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { SiteBar } from '@/components/landing/site-bar'
import { chosenNetwork, PUBLIC_API_URL, sessionCookieName } from '@/lib/server'
import '../dashboard/shop.css'
import '../home.css'
import './developers.css'
import { Developers } from './tools'

const CODE = 'https://github.com/Iwetan77/swipe'

export const metadata: Metadata = {
  title: 'Developers',
  description:
    'Take payments inside your own app or website. Checkout opens over your page, and a signed webhook tells your server when you’re paid.',
}
// The API's address comes from the server's own settings, read when it runs.
export const dynamic = 'force-dynamic'

/** For whoever builds the business's app: a key, the code to paste, and the webhook. */
export default async function DevelopersPage() {
  const signedIn = (await cookies()).has(sessionCookieName(await chosenNetwork()))
  return (
    <div className="home dev">
      <a className="home-skip" href="#main">
        Skip to the page
      </a>
      <SiteBar go={signedIn ? '/dashboard' : '/start'} signedIn={signedIn} />
      <main id="main" className="home-wrap">
        <header className="dev-top">
          <h1>Get paid inside your own app.</h1>
          <p>
            Your customer taps Pay, swipes in a window over your page, and carries on where they
            were. The money goes straight to your Swipe account.
          </p>
          <a
            className="textlink"
            href={`${CODE}/blob/main/docs/APPS.md`}
            target="_blank"
            rel="noreferrer"
          >
            Full guide <Icon name="external" size={16} />
          </a>
        </header>
        <Developers apiUrl={PUBLIC_API_URL} />
      </main>
      <footer className="home-foot on-card dev-foot">
        <div className="home-wrap">
          <nav aria-label="More for developers">
            <a href={`${CODE}/tree/main/examples/shop`}>A working shop</a>
            <a href={`${CODE}/tree/main/packages/sdk`}>TypeScript SDK</a>
            <a href={`${CODE}/tree/main/packages/cli`}>Command line</a>
            <a href={`${CODE}/tree/main/packages/mcp`}>MCP server for agents</a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
