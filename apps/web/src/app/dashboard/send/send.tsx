'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { SendMoney } from '@/components/send-money'
import { PageHead, useShopBusiness } from '@/components/shell'
import { api } from '@/lib/api'
import { dollars } from '@/lib/format'
import { connectAccount, holdsAccount } from '@/lib/wallet'

/** The shop sends its takings on: to one person, right now. Many at once is a payout. */
export function ShopSend() {
  const { account } = useShopBusiness()
  const router = useRouter()
  const [here, setHere] = useState<boolean | null>(null)
  const [balance, setBalance] = useState<string | null>(null)
  useEffect(() => setHere(holdsAccount(account)), [account])
  const look = useCallback(() => {
    api<{ amount: string }>(`/v1/accounts/${account}/balance`).then(
      (b) => setBalance(b.amount),
      () => {},
    )
  }, [account])
  useEffect(look, [look])
  const open = useCallback(() => connectAccount(account), [account])

  return (
    <div className="shop-add">
      <Link href="/dashboard" className="backlink">
        <Icon name="back" size={16} /> Today
      </Link>
      <PageHead
        title="Send money"
        sub={balance === null ? 'To one person, now' : `$${dollars(balance)} in your account`}
      />
      <section className="panel" aria-label="Send money">
        {here === false ? (
          <p>
            Only the owner’s passkey can send, and it isn’t on this device. Open this page on the
            one you set your shop up with.
          </p>
        ) : (
          <SendMoney
            account={account}
            balance={balance}
            open={open}
            onSent={look}
            onShort={() => router.push('/dashboard/add-money')}
          />
        )}
      </section>
      <p className="shop-send-also">
        Paying several people? <Link href="/dashboard/payouts/new">Make a payout</Link>. To a
        Nigerian bank? <Link href="/dashboard/cash-out">Cash out</Link>.
      </p>
    </div>
  )
}
