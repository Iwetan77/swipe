'use client'

import { toBaseUnits } from '@swipe/sdk/money'
import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useMemo, useRef, useState } from 'react'
import { PageHead } from '@/components/shell'
import { api, type Payout, SwipeApiError } from '@/lib/api'
import { units } from '@/lib/format'

/** A rough count while typing: rows that start with an address, and their amounts. The API checks properly. */
function preview(csv: string): { people: number; total: bigint } {
  let people = 0
  let total = 0n
  for (const line of csv.split(/\r?\n/)) {
    const [to, amount] = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''))
    if (!to || !/^[GC][A-Z2-7]{55}$/i.test(to)) continue
    people++
    try {
      total += toBaseUnits((amount ?? '').replace(/^\$|,/g, '') || '0')
    } catch {
      // Not a number yet; the API will say which row.
    }
  }
  return { people, total }
}

export function NewPayout() {
  const router = useRouter()
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [asset, setAsset] = useState<'USDC' | 'EURC'>('USDC')
  const [csv, setCsv] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One key per attempt, so a double tap makes one payout.
  const attempt = useRef(crypto.randomUUID())
  const counted = useMemo(() => preview(csv), [csv])

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    if (f.size > 20_000) {
      setError('That file is too big for one payout. One payout pays up to 60 people.')
      return
    }
    setCsv(await f.text())
    setError(null)
    e.target.value = ''
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !csv.trim()) return
    setBusy(true)
    setError(null)
    try {
      const p = await api<Payout>('/v1/payouts', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: { csv, asset, ...(name.trim() ? { name: name.trim() } : {}) },
      })
      router.push(`/dashboard/payouts/${p.id}`)
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Could not read the list. Try again.')
      attempt.current = crypto.randomUUID()
      setBusy(false)
    }
  }

  const sign = asset === 'EURC' ? '€' : '$'

  return (
    <div className="ponew">
      <Link href="/dashboard/payouts" className="backlink">
        <Icon name="back" size={18} /> Payouts
      </Link>
      <PageHead
        title="New payout"
        sub="Paste or upload a list. You check it, then sign once and everyone is paid."
      />
      <form className="ponew-form panel" onSubmit={submit}>
        <div className="ponew-two">
          <div className="field">
            <label htmlFor={`${id}-name`}>Name (for you)</label>
            <input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="December wages"
              maxLength={80}
              autoComplete="off"
            />
          </div>
          <fieldset className="field">
            <legend className="vh">Currency</legend>
            <span className="ponew-label" aria-hidden="true">
              Pay in
            </span>
            <div className="seg">
              {(['USDC', 'EURC'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={asset === a}
                  onClick={() => setAsset(a)}
                >
                  {a === 'USDC' ? 'Dollars (USDC)' : 'Euros (EURC)'}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="field">
          <div className="ponew-csvhead">
            <label htmlFor={`${id}-csv`}>Who to pay</label>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => file.current?.click()}
            >
              <Icon name="upload" size={18} /> Upload a CSV
            </button>
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="vh"
              tabIndex={-1}
              aria-hidden="true"
              onChange={pick}
            />
          </div>
          <textarea
            id={`${id}-csv`}
            className="ponew-csv mono"
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            placeholder={
              'address,amount,note\nGCHM…M6DT,120.00,Ada (December)\nGBFQ…7E64,85.50,Bayo, driver'
            }
            spellCheck={false}
            aria-describedby={`${id}-csvhint`}
          />
          <p className="hint" id={`${id}-csvhint`}>
            One person per row: their Stellar address, the amount, and a note for your records. A
            header row is fine. Up to 60 people.
          </p>
        </div>

        <div className="ponew-total" aria-live="polite">
          <span>{counted.people === 1 ? '1 person' : `${counted.people} people`}</span>
          <strong>
            {sign}
            {units(counted.total)}
          </strong>
        </div>

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !csv.trim()}>
          {busy ? 'Checking…' : 'Check the list'}
        </button>
        <p className="hint">Nothing is paid yet. You'll see every line before you sign.</p>
      </form>
    </div>
  )
}
