'use client'

import { Icon, type IconName } from '@swipe/ui'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useContext, useEffect } from 'react'
import type { Business } from '@/lib/api'
import { useBusiness } from '@/lib/session'
import { SwipeMark } from './swipe-mark'

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: '/dashboard', label: 'Today', icon: 'home' },
  { href: '/dashboard/payments', label: 'Payments', icon: 'list' },
  { href: '/dashboard/invoices', label: 'Invoices', icon: 'invoice' },
  { href: '/dashboard/payouts', label: 'Payouts', icon: 'payout' },
  { href: '/dashboard/keys', label: 'Keys', icon: 'key' },
]

/** Money in and out: on a phone these share the dock's Payments tab. */
const MONEY = ['/dashboard/payments', '/dashboard/invoices', '/dashboard/payouts']

/** The dock carries Today, Payments (all money) and Keys; Charge sits between them. */
const tabFor = (href: string) => TABS.find((t) => t.href === href) as (typeof TABS)[number]

const current = (path: string, href: string) =>
  href === '/dashboard' ? path === href : path.startsWith(href)

const currentOnDock = (path: string, href: string) =>
  href === '/dashboard/payments' ? MONEY.some((m) => path.startsWith(m)) : current(path, href)

const BusinessContext = createContext<Business | null>(null)

/** The signed-in business, inside the dashboard shell. */
export function useShopBusiness(): Business {
  const b = useContext(BusinessContext)
  if (!b) throw new Error('useShopBusiness outside the dashboard shell')
  return b
}

/**
 * The business's side of Swipe: a rail on desktop (Charge first, then the pages), a dock at the
 * bottom of a phone with Charge in the middle where the thumb is.
 */
export function Shell({ children }: { children: React.ReactNode }) {
  const business = useBusiness()
  const path = usePathname()
  const router = useRouter()
  const settingsOn = path.startsWith('/dashboard/settings')

  useEffect(() => {
    if (business === null) router.replace('/start')
  }, [business, router])

  const tab = (t: (typeof TABS)[number], where: 'rail' | 'dock') => {
    const on = where === 'dock' ? currentOnDock(path, t.href) : current(path, t.href)
    return (
      <Link
        key={t.href}
        href={t.href}
        className={`${where}-tab`}
        aria-current={on ? 'page' : undefined}
      >
        <Icon name={t.icon} size={22} />
        <span>{t.label}</span>
      </Link>
    )
  }

  return (
    <div className="shop">
      <aside className="rail" aria-label="Business">
        <Link href="/" className="rail-brand" aria-label="Swipe home">
          <SwipeMark />
        </Link>
        <Link href="/charge" className="rail-charge">
          <Icon name="tap" size={22} />
          <span>Charge</span>
        </Link>
        <nav className="rail-nav" aria-label="Pages">
          {TABS.map((t) => tab(t, 'rail'))}
        </nav>
        <div className="rail-foot">
          <Link
            href="/dashboard/settings"
            className="rail-tab rail-settings"
            aria-current={settingsOn ? 'page' : undefined}
          >
            <Icon name="settings" size={22} />
            <span className="rail-settings-text">
              <span>Settings</span>
              {business ? <span className="rail-biz">{business.name}</span> : null}
            </span>
          </Link>
        </div>
      </aside>

      <header className="shop-top">
        <Link href="/" className="shop-brand" aria-label="Swipe home">
          <SwipeMark />
        </Link>
        {/* The same button opens settings and closes them, back to Today. */}
        <Link
          href={settingsOn ? '/dashboard' : '/dashboard/settings'}
          className="shop-settings"
          aria-label={settingsOn ? 'Close settings' : 'Settings'}
        >
          <Icon name={settingsOn ? 'close' : 'settings'} size={22} />
        </Link>
      </header>

      <main className="shop-main">
        {business ? (
          <BusinessContext.Provider value={business}>{children}</BusinessContext.Provider>
        ) : (
          <div className="shop-loading" role="status" aria-busy="true" aria-label="Loading" />
        )}
      </main>

      <nav className="dock" aria-label="Business">
        {tab(tabFor('/dashboard'), 'dock')}
        <Link href="/charge" className="dock-charge" aria-label="Charge. Take a payment">
          <Icon name="tap" size={22} />
          <span>Charge</span>
        </Link>
        {tab(tabFor('/dashboard/payments'), 'dock')}
        {tab(tabFor('/dashboard/keys'), 'dock')}
      </nav>
    </div>
  )
}

/** On a phone: switch between the money lists that share the dock's Payments tab. */
export function MoneyNav() {
  const path = usePathname()
  return (
    <nav className="seg money-nav" aria-label="Money">
      <Link
        href="/dashboard/payments"
        aria-current={path.startsWith('/dashboard/payments') ? 'page' : undefined}
      >
        Charges
      </Link>
      <Link
        href="/dashboard/invoices"
        aria-current={path.startsWith('/dashboard/invoices') ? 'page' : undefined}
      >
        Invoices
      </Link>
      <Link
        href="/dashboard/payouts"
        aria-current={path.startsWith('/dashboard/payouts') ? 'page' : undefined}
      >
        Payouts
      </Link>
    </nav>
  )
}

/** A page's title, a line of context, and its own actions. */
export function PageHead({
  title,
  sub,
  children,
}: {
  title: string
  sub?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <header className="pagehead">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {children ? <div className="pagehead-actions">{children}</div> : null}
    </header>
  )
}
