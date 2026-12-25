'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { PayLoading, PayNotice, PayPage } from '@/components/pay-sheet'
import { Receipt, ShareReceipt } from '@/components/receipt'
import { api, type CheckoutView } from '@/lib/api'
import { untilLoaded } from '@/lib/until-loaded'
import { InvoiceDetails } from '../../pay/[id]/invoice-parts'
import '../../pay/pay.css'

/** The receipt of one payment, for whoever is sent its link. */
export function ReceiptPage({ id, first }: { id: string; first: CheckoutView | null }) {
  const [view, setView] = useState(first)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (first) return
    return untilLoaded(
      () => api<CheckoutView>(`/v1/checkout/${id}`),
      setView,
      () => setMissing(true),
    )
  }, [id, first])

  if (missing)
    return (
      <PayNotice ticket title="There’s no receipt here">
        The link may be incomplete. Ask whoever sent it to share it again.
      </PayNotice>
    )
  if (!view) return <PayLoading ticket />
  const ticket = !view.from_app
  if (view.status !== 'paid')
    return (
      <PayNotice ticket={ticket} title="This hasn’t been paid">
        There’s no receipt yet.{' '}
        {view.status === 'requires_payment' ? (
          <Link href={`/pay/${id}`}>Pay {view.business.name} now</Link>
        ) : null}
      </PayNotice>
    )
  return (
    <PayPage
      ticket={ticket}
      look={view.appearance}
      verb="Paid to "
      business={view.business.name}
      amount={view.amount}
      asset={view.asset}
      note={view.description}
      invoiceId={view.invoice_id}
      paid
      after={
        <>
          {view.invoice ? <InvoiceDetails invoice={view.invoice} asset={view.asset} /> : null}
          <ShareReceipt id={id} to={view.business.name} />
        </>
      }
    >
      <Receipt view={view} ticket={ticket} />
    </PayPage>
  )
}
