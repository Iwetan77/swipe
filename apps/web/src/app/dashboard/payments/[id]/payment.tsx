'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Foil, PaidStamp, RechargeCard } from '@/components/card'
import { CopyValue } from '@/components/copy'
import { Qr } from '@/components/qr'
import { ShareReceipt } from '@/components/receipt'
import { ExtraMoney, leftToRefund, Proof, RefundForm, RefundToSend } from '@/components/refunds'
import { useShopBusiness } from '@/components/shell'
import { api, type ChainPayment, type Intent, type Refund, SwipeApiError } from '@/lib/api'
import {
  clock,
  dayAndTime,
  dollars,
  grouped,
  serial,
  shortAddress,
  sign,
  statusText,
  txUrl,
  units,
} from '@/lib/format'
import { useEvents } from '@/lib/session'
import { useKeepAsking } from '@/lib/until-loaded'

const OUTCOME: Record<string, string> = {
  duplicate: 'Paid again after it was paid',
  wrong_amount: 'Wrong amount',
  wrong_token: 'Wrong currency',
  expired: 'Arrived after the link expired',
  canceled: 'Arrived after you cancelled',
}

/** An extra payment as money: it may have come in another currency than the charge's. */
const arrived = (c: ChainPayment, p: Intent) =>
  c.asset === null
    ? `${units(c.amount_units)} of another coin`
    : `${sign(c.asset ?? p.asset)}${units(c.amount_units)}`

/** One charge: the card, what happened to it and when, and the proof. */
export function Payment({ id }: { id: string }) {
  const business = useShopBusiness()
  const [p, setP] = useState<Intent | null>(null)
  const [chain, setChain] = useState<ChainPayment[]>([])
  // Null where the API has no refunds yet.
  const [refunds, setRefunds] = useState<Refund[] | null>(null)
  const [refunding, setRefunding] = useState(false)
  const [missing, setMissing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [intent, payments, back] = await Promise.all([
        api<Intent>(`/v1/payment_intents/${id}`),
        api<{ data: ChainPayment[] }>(`/v1/payment_intents/${id}/payments`),
        api<{ data: Refund[] }>(`/v1/refunds?payment_intent=${id}`).catch(() => null),
      ])
      setP(intent)
      setChain(payments.data)
      if (back) setRefunds(back.data)
    } catch (err) {
      if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])
  const moving = p?.status === 'requires_payment' || refunds?.some((r) => r.status === 'sending')
  useEffect(() => {
    if (!moving) return
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [moving, load])
  useEvents(
    useCallback(
      (type: string, data: unknown) => {
        const { id: about, payment_intent } = data as { id?: string; payment_intent?: string }
        if (type === 'missed' || about === id || payment_intent === id) void load()
      },
      [id, load],
    ),
    true,
  )
  useKeepAsking(load, p === null && !missing)

  async function cancel() {
    setCancelling(true)
    setError(null)
    try {
      setP(await api<Intent>(`/v1/payment_intents/${id}/cancel`, { method: 'POST' }))
    } catch (err) {
      setError((err as Error).message)
      void load()
    } finally {
      setCancelling(false)
    }
  }

  if (missing)
    return (
      <section className="empty">
        <h2>No such payment</h2>
        <p>It may belong to another business, or the link is incomplete.</p>
        <Link className="textlink" href="/dashboard/payments">
          Back to payments
        </Link>
      </section>
    )
  if (!p)
    return <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />

  const open = p.status === 'requires_payment'
  const paid = p.status === 'paid'
  const extra = chain.filter((c) => c.outcome !== 'settled')
  const took =
    p.paid_at !== null
      ? (new Date(p.paid_at).getTime() - new Date(p.created_at).getTime()) / 1000
      : null
  const toSend = refunds?.filter((r) => r.status === 'requested' || r.status === 'sending') ?? []
  const left = paid && refunds ? leftToRefund(p.amount_units, refunds, null) : 0n
  const steps: { label: string; at?: string; tx?: string; state: 'done' | 'now' | 'off' }[] = [
    { label: 'Charge started', at: p.created_at, state: 'done' },
    paid
      ? {
          label: p.naira
            ? `Paid in naira, ₦${dollars(p.naira.ngn)}`
            : p.crypto
              ? `Paid with ${grouped(p.crypto.sent)} ${p.crypto.symbol} on ${p.crypto.chain}`
              : p.paid_via === 'transfer'
                ? 'Paid from a Stellar wallet'
                : 'Paid with Swipe',
          at: p.paid_at ?? undefined,
          state: 'done',
        }
      : open
        ? { label: `Waiting for the customer, until ${clock(p.expires_at)}`, state: 'now' }
        : {
            label: statusText[p.status],
            at: p.status === 'expired' ? p.expires_at : undefined,
            state: 'off',
          },
    ...extra.map((c) => ({
      label: `${OUTCOME[c.outcome] ?? c.outcome}, ${arrived(c, p)}`,
      state: 'off' as const,
    })),
    ...(refunds ?? [])
      .filter((r) => r.status === 'refunded')
      .reverse()
      .map((r) => ({
        label: `${sign(r.asset)}${dollars(r.amount)} sent back${r.reason ? `: ${r.reason}` : ''}`,
        at: r.refunded_at ?? undefined,
        tx: r.tx ?? undefined,
        state: 'done' as const,
      })),
  ]

  return (
    <>
      <Link href="/dashboard/payments" className="backlink">
        <Icon name="back" size={16} /> Payments
      </Link>

      <div className="detail">
        <div className="detail-main">
          <RechargeCard
            issuer={statusText[p.status]}
            amount={p.amount}
            asset={p.asset}
            invoiceId={p.invoice_id}
            note={p.description}
            void={p.status === 'expired' || p.status === 'canceled'}
            labelledBy="detail-amount"
          >
            {open ? (
              <>
                <Foil
                  scraped={false}
                  label={
                    <>
                      Waiting for payment
                      <span className="foil-sub">Link works until {clock(p.expires_at)}</span>
                    </>
                  }
                >
                  {null}
                </Foil>
                <Qr value={p.checkout_url} label="QR code to pay this charge" size={184} />
                <CopyValue label="Payment link" value={p.checkout_url} />
                <button
                  type="button"
                  className="btn btn-quiet btn-block"
                  onClick={cancel}
                  disabled={cancelling}
                >
                  {cancelling ? 'Cancelling…' : 'Cancel this charge'}
                </button>
                {error ? (
                  <p className="error" role="alert">
                    {error}
                  </p>
                ) : null}
              </>
            ) : paid ? (
              <>
                <Foil scraped label="">
                  <PaidStamp>
                    {p.paid_at ? dayAndTime(p.paid_at) : 'Paid'}
                    {took !== null && took >= 0 && took < 3600
                      ? `, ${took < 60 ? `${Math.round(took)} seconds` : `${Math.round(took / 60)} minutes`} after it started`
                      : ''}
                  </PaidStamp>
                </Foil>
                <ShareReceipt id={p.id} to={business.name} />
                {left > 0n && !refunding ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-block"
                    onClick={() => setRefunding(true)}
                  >
                    Refund
                  </button>
                ) : null}
              </>
            ) : (
              <p className="detail-closed">
                {extra.length > 0
                  ? 'This charge wasn’t paid, but money arrived for it.'
                  : 'Nothing was taken on this charge.'}
              </p>
            )}
          </RechargeCard>

          {refunding && left > 0n ? (
            <RefundForm
              intent={p}
              left={left}
              onAsked={() => {
                setRefunding(false)
                void load()
              }}
              onClose={() => setRefunding(false)}
            />
          ) : null}
          {toSend.map((r) => (
            <RefundToSend
              key={r.id}
              refund={r}
              account={business.account}
              intent={p}
              onChange={load}
            />
          ))}

          {extra.length > 0 ? (
            <section className="panel panel-warn" aria-label="Money to send back">
              <h2>Money to send back</h2>
              <p>
                The customer sent money that didn’t pay this charge. It is in your account until you
                send it back.
              </p>
              <ul className="refunds">
                {extra.map((c) =>
                  refunds && c.asset ? (
                    <ExtraMoney
                      key={c.event_id}
                      extra={c}
                      what={arrived(c, p)}
                      why={OUTCOME[c.outcome] ?? c.outcome}
                      refunds={refunds}
                      intent={p}
                      onChange={load}
                    />
                  ) : (
                    <li key={c.event_id} className="refund">
                      <strong>{arrived(c, p)}</strong>
                      <span>{OUTCOME[c.outcome] ?? c.outcome}</span>
                      <CopyValue label="From" value={c.from} display={shortAddress(c.from)} />
                      <Proof tx={c.tx_hash} />
                    </li>
                  ),
                )}
              </ul>
            </section>
          ) : null}
        </div>

        <div className="detail-side">
          <section className="panel" aria-label="Timeline">
            <h2>Timeline</h2>
            <ol className="timeline">
              {steps.map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: two refunds can read the same
                <li key={i} data-state={s.state}>
                  <span className="timeline-dot" />
                  <span>
                    <strong>{s.label}</strong>
                    {s.at ? <span>{dayAndTime(s.at)}</span> : null}
                    {s.tx ? <Proof tx={s.tx} /> : null}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section className="panel" aria-label="Details">
            <h2>Details</h2>
            <dl className="facts-grid">
              <div>
                <dt>Serial</dt>
                <dd className="mono">{serial(p.invoice_id)}</dd>
              </div>
              <div>
                <dt>Charge</dt>
                <dd className="mono">{p.id}</dd>
              </div>
              <div>
                <dt>Paid to</dt>
                <dd className="mono" title={p.pay_to}>
                  {shortAddress(p.pay_to)}
                </dd>
              </div>
              {p.link ? (
                <div>
                  <dt>Payment link</dt>
                  <dd>
                    <Link className="textlink" href={`/dashboard/links/${p.link.id}`}>
                      {p.link.title}
                    </Link>
                  </dd>
                </div>
              ) : null}
              {Object.entries(p.metadata).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
              {p.payer ? (
                <div>
                  <dt>Paid by</dt>
                  <dd className="mono" title={p.payer}>
                    {shortAddress(p.payer)}
                  </dd>
                </div>
              ) : null}
              {p.paid_tx ? (
                <div>
                  <dt>Proof</dt>
                  <dd>
                    <a
                      className="textlink"
                      href={txUrl(p.paid_tx)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {p.paid_tx.slice(0, 8)} <Icon name="external" size={14} />
                    </a>
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>Fee</dt>
                <dd>$0.00 to the customer, paid by Swipe</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </>
  )
}
