'use client'

import { useEffect, useState } from 'react'
import { SwipeMark } from '@/components/swipe-mark'
import { api, type PayLinkView, SwipeApiError } from '@/lib/api'
import { dollars } from '@/lib/format'
import { Checkout } from '../../pay/[id]/checkout'
import '../../pay/pay.css'

/**
 * A someone-else-pays link. While it's live it opens the payment with the asker's name on it;
 * after 24 hours it only says who to ask for a new one.
 */
export function PayForSomeone({ link }: { link: string }) {
  const [view, setView] = useState<PayLinkView | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    api<PayLinkView>(`/v1/pay_links/${link}`)
      .then(setView)
      .catch((err) => {
        if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
      })
  }, [link])

  if (view?.checkout)
    return <Checkout id={view.checkout} askedBy={{ name: view.from_name, note: view.note }} />

  return (
    <main className="pay">
      <header className="pay-head">
        <SwipeMark />
      </header>
      {missing ? (
        <div className="pay-notice">
          <h1>This link doesn’t work</h1>
          <p>It may be incomplete. Ask whoever sent it for a new one.</p>
        </div>
      ) : !view ? (
        <div className="rcard rcard-skeleton" role="status" aria-busy="true" aria-label="Loading" />
      ) : (
        <div className="pay-notice">
          <h1>{view.status === 'expired' ? 'This link has expired' : 'This payment has closed'}</h1>
          <p>
            {view.status === 'expired'
              ? `${view.from_name}’s link to pay ${view.business.name} $${dollars(view.amount)} lasted 24 hours. Ask ${view.from_name} for a new one.`
              : `${view.business.name} closed this payment. Nothing was taken.`}
          </p>
        </div>
      )}
    </main>
  )
}
