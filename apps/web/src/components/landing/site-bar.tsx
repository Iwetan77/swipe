'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight } from '@/components/icons'
import { SwipeMark } from '@/components/swipe-mark'
import './site-bar.css'

const CODE = 'https://github.com/Iwetan77/swipe'

type Item = [label: string, line: string, href: string]

const MENUS: { name: string; items: Item[] }[] = [
  {
    name: 'Shops',
    items: [
      ['Charge', 'Take a payment on your phone', '/#charge'],
      ['Pay out', 'Pay everyone with one swipe', '/#payouts'],
      ['Keys', 'Let staff spend, inside a limit', '/#keys'],
    ],
  },
  {
    name: 'Developers',
    items: [
      ['Payments in your app', 'Checkout over your own page', '/developers'],
      ['AI agents', 'Give one a key it can’t overspend', `${CODE}/tree/main/packages/mcp`],
      ['Command line', 'Run a business from a terminal', `${CODE}/tree/main/packages/cli`],
    ],
  },
]

const LINKS: [label: string, href: string][] = [
  ['Receipts', '/#proof'],
  ['Help', '/#faq'],
]

/** Inside the page it scrolls, inside the site it moves on, and code opens beside it. */
function SiteLink(props: { href: string; onClick?: () => void; children: React.ReactNode }) {
  const { href, onClick, children } = props
  const path = usePathname()
  if (href.startsWith('https:'))
    return (
      <a href={href} target="_blank" rel="noreferrer" onClick={onClick}>
        {children}
      </a>
    )
  if (href.startsWith('/#') && path === '/')
    return (
      <a href={href.slice(1)} onClick={onClick}>
        {children}
      </a>
    )
  return (
    <Link href={href} onClick={onClick}>
      {children}
    </Link>
  )
}

/** The bar that floats over Swipe's public pages: menus on a wide screen, one list on a phone. */
export function SiteBar({ go, signedIn }: { go: string; signedIn: boolean }) {
  const id = useId()
  const bar = useRef<HTMLDivElement>(null)
  /** The open menu's name; "all" is the phone's list. */
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(null)
      bar.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const close = () => setOpen(null)
  const mouse = (e: React.PointerEvent) => e.pointerType === 'mouse'

  const item = ([label, line, href]: Item) => (
    <li key={href}>
      <SiteLink href={href} onClick={close}>
        <strong>{label}</strong>
        <small>{line}</small>
      </SiteLink>
    </li>
  )

  return (
    <header className="bar">
      <div className="bar-in" ref={bar}>
        <Link className="bar-mark" href="/" aria-label="Swipe home" onClick={close}>
          <SwipeMark />
        </Link>

        <nav className="bar-nav" aria-label="Swipe">
          {MENUS.map((m) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: the button opens it; the mouse only saves a click
            <div
              key={m.name}
              className="bar-menu"
              onPointerEnter={(e) => mouse(e) && setOpen(m.name)}
              onPointerLeave={(e) => mouse(e) && setOpen((o) => (o === m.name ? null : o))}
            >
              <button
                type="button"
                aria-expanded={open === m.name}
                aria-controls={`${id}-${m.name}`}
                onClick={(e) => {
                  // A mouse has already opened it on the way in.
                  const pointed = (e.nativeEvent as PointerEvent).pointerType === 'mouse'
                  setOpen(open === m.name && !pointed ? null : m.name)
                }}
              >
                {m.name}
                <span className="bar-chev" aria-hidden="true" />
              </button>
              <div className="bar-drop" id={`${id}-${m.name}`} hidden={open !== m.name}>
                <ul>{m.items.map(item)}</ul>
              </div>
            </div>
          ))}
          {LINKS.map(([label, href]) => (
            <SiteLink key={href} href={href}>
              {label}
            </SiteLink>
          ))}
        </nav>

        <Link className="bar-money" href="/wallet">
          My wallet
        </Link>
        <Link className="bar-go" href={go}>
          {signedIn ? 'Open Swipe' : 'Get paid'}
          <span aria-hidden="true">
            <ArrowRight size={18} />
          </span>
        </Link>
        <button
          type="button"
          className="bar-all"
          aria-expanded={open === 'all'}
          aria-controls={`${id}-all`}
          aria-label="Menu"
          onClick={() => setOpen(open === 'all' ? null : 'all')}
        >
          {open === 'all' ? <Icon name="close" size={22} /> : <span aria-hidden="true" />}
        </button>

        <nav className="bar-list" id={`${id}-all`} aria-label="Menu" hidden={open !== 'all'}>
          <ul>
            {MENUS.flatMap((m) => m.items.slice(0, m.name === 'Shops' ? 3 : 1)).map(item)}
            <li>
              <SiteLink href="/#faq" onClick={close}>
                <strong>Help</strong>
                <small>Questions people ask</small>
              </SiteLink>
            </li>
            <li>
              <SiteLink href="/wallet" onClick={close}>
                <strong>My wallet</strong>
                <small>Your own money</small>
              </SiteLink>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  )
}
