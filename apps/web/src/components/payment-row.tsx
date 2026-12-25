import { Icon } from '@swipe/ui'
import Link from 'next/link'
import type { Intent } from '@/lib/api'
import { clock, dollars, sign, statusText } from '@/lib/format'

/** Where it stands, in a few words: "Paid", "Refunded", or "$2.50 refunded" of it. */
export function standing(i: Intent): string {
  const back = Number(i.amount_refunded ?? 0)
  if (i.status !== 'paid' || back === 0) return statusText[i.status]
  if (back >= Number(i.amount)) return 'Refunded'
  return `Paid, ${sign(i.asset)}${dollars(i.amount_refunded ?? '0')} refunded`
}

/** One charge: what it was for, where it stands, and the money. Opens the charge. */
export function PaymentRow({
  intent,
  fresh,
  showDate,
}: {
  intent: Intent
  fresh?: boolean
  showDate?: boolean
}) {
  const when = intent.paid_at ?? intent.created_at
  const open = intent.status === 'requires_payment'
  return (
    <li className="row-item" data-new={fresh || undefined}>
      <Link href={`/dashboard/payments/${intent.id}`} className="row" data-status={intent.status}>
        <span className="row-icon">
          <Icon name={intent.status === 'paid' ? 'check' : open ? 'tap' : 'close'} size={18} />
        </span>
        <span className="row-text">
          <span className="row-title" data-none={intent.description ? undefined : true}>
            {intent.description ?? 'Payment'}
          </span>
          <span className="row-sub">
            {standing(intent)},{' '}
            {showDate
              ? `${new Date(when).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, `
              : ''}
            {clock(when)}
          </span>
        </span>
        <span className="row-amount">
          {`${intent.status === 'paid' ? '+' : ''}${sign(intent.asset)}${dollars(intent.amount)}`}
        </span>
        <span className="row-go" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </Link>
    </li>
  )
}
