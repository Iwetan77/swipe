import Link from 'next/link'
import { isTestnet } from '@/lib/format'
import { SwipeMark } from './swipe-mark'

/** The blue bar across the owner's screens. */
export function TopBar({
  business,
  current,
}: {
  business?: string
  current: 'till' | 'dashboard'
}) {
  return (
    <header className="topbar">
      <Link href="/" className="topbar-brand" aria-label="Swipe home">
        <SwipeMark />
      </Link>
      <nav aria-label="Main" className="topbar-nav">
        <Link href="/till" aria-current={current === 'till' ? 'page' : undefined}>
          Till
        </Link>
        <Link href="/dashboard" aria-current={current === 'dashboard' ? 'page' : undefined}>
          Payments
        </Link>
      </nav>
      <div className="topbar-end">
        {business ? <span className="topbar-biz">{business}</span> : null}
        {isTestnet ? <span className="net">Testnet</span> : null}
      </div>
    </header>
  )
}
