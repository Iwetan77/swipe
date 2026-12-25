'use client'

import { Icon } from '@swipe/ui'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { goodAmount } from '@/components/amount-field'
import { PayLoading, PayNotice, PayPage } from '@/components/pay-sheet'
import { api, type PublicLink, SwipeApiError } from '@/lib/api'
import { dollars, sign, typedAmount } from '@/lib/format'
import { hostApp } from '@/lib/host-app'
import { Subscribe } from './subscribe'
import '../../pay/pay.css'
import '@/components/send-money.css'
import './pay-link.css'

/**
 * A payment link as the customer opens it: what it's for and what it costs, then who they are if
 * the business asked. Each customer gets a payment of their own, on the usual checkout.
 */
export function PayLink({
  slug,
  first,
  overApp,
}: {
  slug: string
  first: PublicLink | null
  /** Opened over someone's own site by swipe.js. */
  overApp: boolean
}) {
  const id = useId()
  const router = useRouter()
  const [link, setLink] = useState(first)
  const [missing, setMissing] = useState(false)
  const [typed, setTyped] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inWindow, setInWindow] = useState(false)
  /** One key per thing asked for, so a double tap or a retry opens one payment. */
  const attempt = useRef({ asked: '', key: '' })

  useEffect(() => {
    setInWindow(hostApp() !== null)
    if (first) return
    api<PublicLink>(`/v1/l/${slug}`).then(setLink, (err) => {
      if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
      else setError('Could not open this link. Check your connection and try again.')
    })
  }, [slug, first])

  const amount = link?.amount ?? typed
  const ready = link && (link.amount || goodAmount(typed)) && (!link.ask_name || name.trim())

  async function go(e: React.FormEvent) {
    e.preventDefault()
    if (!link || !ready || busy) return
    setBusy(true)
    setError(null)
    const json = {
      ...(link.amount ? {} : { amount: typed }),
      ...(link.ask_name ? { name: name.trim() } : {}),
    }
    const asked = JSON.stringify(json)
    if (attempt.current.asked !== asked) attempt.current = { asked, key: crypto.randomUUID() }
    try {
      const { checkout } = await api<{ checkout: string }>(`/v1/l/${slug}/pay`, {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current.key },
        json,
      })
      router.push(`/pay/${checkout}${window.location.search}`)
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Could not start. Try again.')
      setBusy(false)
      if (err instanceof SwipeApiError && err.code === 'link_off')
        setLink({ ...link, active: false })
    }
  }

  const ticket = !(overApp || inWindow)

  if (missing)
    return (
      <PayNotice ticket={ticket} title="This link doesn’t work">
        It may be incomplete. Ask whoever sent it for a new one.
      </PayNotice>
    )
  if (!link)
    return error ? (
      <PayNotice ticket={ticket} title="No connection">
        {error}
      </PayNotice>
    ) : (
      <PayLoading ticket={ticket} />
    )

  const leave = inWindow ? (
    <button type="button" className="pay-leave" onClick={() => window.close()}>
      <Icon name="close" size={18} /> Cancel
    </button>
  ) : null
  const { amount: price, every } = link
  if (price && every)
    return (
      <Subscribe
        slug={slug}
        link={{ ...link, amount: price, every }}
        ticket={ticket}
        leave={leave}
      />
    )

  return (
    <PayPage
      ticket={ticket}
      leave={leave}
      verb={link.active ? 'Pay ' : ''}
      business={link.business.name}
      amount={goodAmount(amount) || link.amount ? amount : '0'}
      asset={link.asset}
      note={link.title}
      closed={!link.active}
    >
      {link.active ? (
        <form className="plink" onSubmit={go}>
          {link.note ? <p className="plink-note">{link.note}</p> : null}
          {link.amount ? null : (
            <div className="sendm-amount">
              <label htmlFor={`${id}-a`}>How much?</label>
              <div className="sendm-amount-box">
                <span aria-hidden="true">{sign(link.asset)}</span>
                <input
                  id={`${id}-a`}
                  inputMode="decimal"
                  value={typed}
                  onChange={(e) => setTyped(typedAmount(e.target.value))}
                  placeholder="0"
                  autoComplete="off"
                  disabled={busy}
                />
              </div>
            </div>
          )}
          {link.ask_name ? (
            <div className="field">
              <label htmlFor={`${id}-n`}>Your name</label>
              <input
                id={`${id}-n`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="So they know who paid"
                maxLength={60}
                autoComplete="name"
                enterKeyHint="go"
                disabled={busy}
              />
            </div>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary btn-block" disabled={!ready || busy}>
            {busy
              ? 'One moment…'
              : goodAmount(amount) || link.amount
                ? `Continue to pay ${sign(link.asset)}${dollars(amount)}`
                : 'Continue'}
          </button>
        </form>
      ) : (
        <p className="pay-closed">
          {link.business.name} isn’t taking payments here any more. Ask them for a new link.
        </p>
      )}
    </PayPage>
  )
}
