'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, type Subscription, SwipeApiError } from '@/lib/api'
import { dayOf } from '@/lib/format'
import { useEvents } from '@/lib/session'

const how = (s: Subscription) => {
  if (s.status === 'ended')
    return s.ended_by === 'business'
      ? 'You stopped it'
      : s.ended_by === 'customer'
        ? 'They stopped it'
        : 'Ended: not paid for a week'
  if (s.status === 'past_due') return `Late. ${s.problem ?? 'It will be tried again.'}`
  return s.next_payment_at ? `Next payment ${dayOf(s.next_payment_at)}` : ''
}

/** Everyone who pays regularly through a link, and a way to stop charging one. */
export function Subscribers({ link }: { link: string }) {
  const [rows, setRows] = useState<Subscription[] | null>(null)
  const [stopping, setStopping] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const all = await api<{ data: Subscription[] }>(`/v1/subscriptions?link=${link}`).catch(
      () => null,
    )
    if (all) setRows(all.data)
  }, [link])
  useEffect(() => {
    void load()
  }, [load])
  useEvents(
    useCallback(() => void load(), [load]),
    true,
  )

  async function stop(id: string) {
    setBusy(true)
    setError(null)
    try {
      await api(`/v1/subscriptions/${id}/cancel`, { method: 'POST', json: {} })
      setStopping(null)
      await load()
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'That didn’t work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!rows) return null
  const going = rows.filter((s) => s.status !== 'ended').length
  return (
    <section className="invdoc-links" aria-labelledby="linkdoc-subs">
      <h2 id="linkdoc-subs">
        {going === 0 ? 'No subscribers yet' : `${going} subscriber${going === 1 ? '' : 's'}`}
      </h2>
      {rows.length ? (
        <ul className="rows">
          {rows.map((s) => {
            const name = s.customer.name ?? 'Someone'
            return (
              <li key={s.id} className="row-item">
                <div className="row sub-row" data-off={s.status === 'ended' || undefined}>
                  <span className="row-text">
                    <span className="row-title">{name}</span>
                    <span className="row-sub">{how(s)}</span>
                  </span>
                  {s.status === 'ended' ? null : stopping === s.id ? (
                    <span className="sub-sure">
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        onClick={() => void stop(s.id)}
                        disabled={busy}
                      >
                        {busy ? 'Stopping…' : 'Stop it'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => setStopping(null)}
                        disabled={busy}
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => setStopping(s.id)}
                      aria-label={`Stop charging ${name}`}
                    >
                      Stop
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="hint">People who agree to pay regularly are listed here.</p>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
