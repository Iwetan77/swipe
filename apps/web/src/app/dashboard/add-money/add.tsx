'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { AddMoney } from '@/components/add-money'
import { PageHead, useShopBusiness } from '@/components/shell'
import { api } from '@/lib/api'
import { dollars } from '@/lib/format'

/** The shop puts its own money in, to pay staff and suppliers from. */
export function ShopAddMoney() {
  const { account } = useShopBusiness()
  const [balance, setBalance] = useState<string | null>(null)
  const look = useCallback(() => {
    api<{ amount: string }>(`/v1/accounts/${account}/balance`).then(
      (b) => setBalance(b.amount),
      () => {},
    )
  }, [account])
  useEffect(look, [look])

  return (
    <div className="shop-add">
      <Link href="/dashboard" className="backlink">
        <Icon name="back" size={16} /> Today
      </Link>
      <PageHead
        title="Add money"
        sub={balance === null ? 'To pay people from' : `$${dollars(balance)} in your account now`}
      />
      <section className="panel" aria-label="Add money">
        <AddMoney account={account} suggest="20" onAdded={look} />
      </section>
    </div>
  )
}
