'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { MoneyNav, PageHead } from '@/components/shell'
import { api, type Invoice, type InvoiceStatus } from '@/lib/api'
import { dollars, units } from '@/lib/format'
import { useEvents } from '@/lib/session'

const FILTERS: { label: string; status?: InvoiceStatus }[] = [
  { label: 'All' },
  { label: 'Open', status: 'open' },
  { label: 'Overdue', status: 'overdue' },
  { label: 'Paid', status: 'paid' },
  { label: 'Cancelled', status: 'canceled' },
]

export const INVOICE_STATUS: Record<InvoiceStatus, string> = {
  open: 'Open',
  overdue: 'Overdue',
  paid: 'Paid',
  canceled: 'Cancelled',
  expired: 'Closed',
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** One line of context under an invoice's name: when it's due, or when it was settled. */
export function invoiceWhen(inv: Invoice): string {
  if (inv.status === 'paid' && inv.paid_at) return `Paid ${shortDate(inv.paid_at)}`
  if (inv.status === 'overdue') return `Was due ${shortDate(inv.due_at)}`
  if (inv.status === 'open') return `Due ${shortDate(inv.due_at)}`
  return INVOICE_STATUS[inv.status]
}

/** Every invoice, newest first, with what is still owed at the top. */
export function Invoices() {
  const status = useSearchParams().get('status') as InvoiceStatus | null
  const [rows, setRows] = useState<Invoice[] | null>(null)
  const [owed, setOwed] = useState<{ open: bigint; overdue: bigint } | null>(null)

  const load = useCallback(async () => {
    const all = await api<{ data: Invoice[] }>('/v1/invoices').catch(() => null)
    if (!all) return
    const sum = (s: InvoiceStatus) =>
      all.data.filter((i) => i.status === s).reduce((n, i) => n + BigInt(i.amount_units), 0n)
    setOwed({ open: sum('open'), overdue: sum('overdue') })
    setRows(status ? all.data.filter((i) => i.status === status) : all.data)
  }, [status])

  useEffect(() => {
    setRows(null)
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )

  const sub = useMemo(() => {
    if (!owed) return undefined
    const parts = [`$${units(owed.open)} open`]
    if (owed.overdue > 0n) parts.push(`$${units(owed.overdue)} overdue`)
    return parts.join(' · ')
  }, [owed])

  return (
    <div className="payments invoices">
      <MoneyNav />
      <PageHead title="Invoices" sub={sub}>
        <Link href="/dashboard/invoices/new" className="btn btn-primary">
          <Icon name="plus" size={20} /> New invoice
        </Link>
      </PageHead>

      <div className="payments-bar">
        <nav className="seg" aria-label="Show">
          {FILTERS.map((f) => (
            <Link
              key={f.label}
              href={f.status ? `/dashboard/invoices?status=${f.status}` : '/dashboard/invoices'}
              aria-current={(f.status ?? null) === status ? 'page' : undefined}
            >
              {f.label}
            </Link>
          ))}
        </nav>
      </div>

      {rows === null ? (
        <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <section className="empty">
          <h2>
            {status ? `No ${INVOICE_STATUS[status].toLowerCase()} invoices` : 'No invoices yet'}
          </h2>
          <p>
            Bill a customer for goods or work. They pay by swipe or from any Stellar wallet, or send
            the bill to someone who pays for them.
          </p>
          <Link href="/dashboard/invoices/new" className="btn btn-primary">
            Write an invoice
          </Link>
        </section>
      ) : (
        <ol className="rows">
          {rows.map((inv) => (
            <li key={inv.id} className="row-item">
              <Link
                href={`/dashboard/invoices/${inv.id}`}
                className="row invoice-row"
                data-invoice={inv.status}
              >
                <span className="row-icon">
                  <Icon name={inv.status === 'paid' ? 'check' : 'invoice'} size={18} />
                </span>
                <span className="row-text">
                  <span className="row-title">{inv.customer.name}</span>
                  <span className="row-sub">
                    <span className="mono">{inv.number}</span> · {invoiceWhen(inv)}
                  </span>
                </span>
                <span className="row-amount">
                  {inv.status === 'paid' ? '+' : ''}${dollars(inv.amount)}
                </span>
                <span className="row-go" aria-hidden="true">
                  <Icon name="chevron" size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
