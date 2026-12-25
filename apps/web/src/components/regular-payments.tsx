'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, type MySubscription } from '@/lib/api'
import { dayOf, dollars, each, sign } from '@/lib/format'

/** What a person's account pays by itself. Each one opens where it can be stopped. */
export function RegularPayments({ account }: { account: string }) {
  const [rows, setRows] = useState<MySubscription[]>([])
  useEffect(() => {
    let gone = false
    api<{ data: MySubscription[] }>(`/v1/accounts/${account}/subscriptions`).then(
      (all) => !gone && setRows(all.data),
      // An older server has none.
      () => {},
    )
    return () => {
      gone = true
    }
  }, [account])

  if (!rows.length) return null
  return (
    <section className="wallet-add wallet-regular" aria-labelledby="regular-h">
      <h2 id="regular-h">Regular payments</h2>
      <ul>
        {rows.map((s) => (
          <li key={s.id}>
            <Link href={`/l/${s.slug}`}>
              <span>
                {s.title}
                <small>
                  {s.business.name}
                  {s.status === 'past_due'
                    ? ' · didn’t go through'
                    : s.next_payment_at
                      ? ` · next ${dayOf(s.next_payment_at)}`
                      : ''}
                </small>
              </span>
              <strong>
                {sign(s.asset)}
                {dollars(s.amount)} {each(s.every)}
              </strong>
              <Icon name="chevron" size={16} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
