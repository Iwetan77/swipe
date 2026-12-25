import { Odometer } from '@swipe/ui'
import { dollars } from '@/lib/format'
import { RechargeCard } from './card'

/** What the shop has, as big as what it has taken: it rolls when money comes in or goes out. */
export function Balance({ amount }: { amount: string | null }) {
  return (
    <div className="shop-balance">
      {amount === null ? (
        <div className="rcard rcard-loading" role="status" aria-label="Loading your balance" />
      ) : (
        <RechargeCard
          issuer="In your account"
          amount={amount}
          asset="USDC"
          invoiceId={null}
          labelledBy="shop-balance"
          denom={<Odometer value={dollars(amount)} />}
        />
      )}
    </div>
  )
}
