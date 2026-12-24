'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import { PageHead, useShopBusiness } from '@/components/shell'
import { Withdraw } from '@/components/withdraw'
import { api } from '@/lib/api'
import { dollars } from '@/lib/format'
import { connectAccount, holdsAccount } from '@/lib/wallet'

/** The shop's takings on their way out, to one place. Many people at once is a payout. */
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
        title="Move money out"
        sub={
          balance === null
            ? 'To your bank, a crypto wallet or a person'
            : `$${dollars(balance)} in your account`
        }
      />
      <section className="panel" aria-label="Move money out">
        {here === false ? (
          <p>
            Only the owner’s passkey can send, and it isn’t on this device. Open this page on the
            one you set your shop up with.
          </p>
        ) : (
          <Withdraw
            account={account}
            balance={balance}
            open={open}
            onSent={look}
            onShort={() => router.push('/dashboard/add-money')}
          />
        )}
      </section>
      <p className="shop-send-also">
        Paying several people? <Link href="/dashboard/payouts/new">Make a payout</Link>.
      </p>
    </div>
  )
}
