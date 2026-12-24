'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { PageHead, useShopBusiness } from '@/components/shell'
import { api, type Payout, SwipeApiError } from '@/lib/api'
import { dollars, units } from '@/lib/format'
import { amountOf, blank, isAddress, isBlank, MAX_PAYEES, type Payee, readList } from '@/lib/payees'
import { findPayee, knownPayee } from './find'
import { PayeeRow, wrongWith } from './payee-row'

const LIKE = ['Ada Obi', 'Bayo, driver', 'Chidi']

export function NewPayout() {
  const router = useRouter()
  const { account } = useShopBusiness()
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [name, setName] = useState('')
  const [asset, setAsset] = useState<'USDC' | 'EURC'>('USDC')
  const [payees, setPayees] = useState<Payee[]>([])
  const [balance, setBalance] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The strip to put the cursor in once it is on the page.
  const goTo = useRef<number | null>(null)
  // One key per attempt, so a double tap makes one payout.
  const attempt = useRef(crypto.randomUUID())

  // Two empty strips to start with, made here because their ids are random.
  useEffect(() => setPayees([blank(), blank()]), [])
  useEffect(() => {
    api<{ amount: string }>(`/v1/accounts/${account}/balance`).then(
      (b) => setBalance(b.amount),
      () => {},
    )
  }, [account])
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a strip has been added
  useEffect(() => {
    if (goTo.current === null) return
    list.current?.children[goTo.current]?.querySelector('input')?.focus()
    goTo.current = null
  }, [payees.length])

  const filled = payees.filter((p) => !isBlank(p))
  const total = filled.reduce((n, p) => n + (amountOf(p) ?? 0n), 0n)
  const sign = asset === 'EURC' ? '€' : '$'
  const short =
    asset === 'USDC' &&
    balance !== null &&
    Number(units(total).replaceAll(',', '')) > Number(balance)

  function add() {
    if (payees.length >= MAX_PAYEES) return
    goTo.current = payees.length
    setPayees([...payees, blank()])
  }

  function goOn(from: number) {
    if (from + 1 >= payees.length) add()
    else list.current?.children[from + 1]?.querySelector('input')?.focus()
  }

  /** Put a list in at a strip: over the empty ones, after the people already there. */
  function fill(text: string, at: number) {
    const people = readList(text)
    const before = payees.slice(0, at).filter((p) => !isBlank(p))
    const after = payees.slice(at).filter((p) => !isBlank(p))
    const all = [...before, ...people, ...after]
    if (!people.length) return setError('There is nobody on that list.')
    if (all.length > MAX_PAYEES)
      return setError(
        `One payout pays up to ${MAX_PAYEES} people, and that makes ${all.length}. Split the list in two.`,
      )
    setError(null)
    setPayees(all)
  }

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > 20_000)
      return setError(`That file is too big. One payout pays up to ${MAX_PAYEES} people.`)
    fill(await f.text(), payees.length)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    if (!filled.length) {
      list.current?.querySelector('input')?.focus()
      return setError('Add someone to pay first.')
    }
    setBusy(true)
    setTried(true)
    // The empty strips go, so what is left on the page is what will be paid.
    setPayees(filled)
    await Promise.all(filled.map((p) => (isAddress(p.to) ? findPayee(p.to) : null)))
    const wrong = filled.findIndex((p) => wrongWith(p, account, knownPayee(p.to)))
    if (wrong >= 0) {
      setBusy(false)
      const boxes = list.current?.children[wrong]?.querySelectorAll('input')
      const p = filled[wrong]
      const amountOnly = p && isAddress(p.to) && !knownPayee(p.to)?.stop
      boxes?.[amountOnly ? 2 : 1]?.focus()
      return
    }
    try {
      const lines = filled.map((p) => {
        const label = p.name.trim() || knownPayee(p.to)?.who?.name
        return { to: p.to, amount: p.amount, ...(label ? { label } : {}) }
      })
      const made = await api<Payout>('/v1/payouts', {
        method: 'POST',
        headers: { 'idempotency-key': attempt.current },
        json: { lines, asset, ...(name.trim() ? { name: name.trim() } : {}) },
      })
      router.push(`/dashboard/payouts/${made.id}`)
    } catch (err) {
      setError(
        err instanceof SwipeApiError ? err.message : 'Could not save this payout. Try again.',
      )
      attempt.current = crypto.randomUUID()
      setBusy(false)
    }
  }

  return (
    <div className="ponew">
      <Link href="/dashboard/payouts" className="backlink">
        <Icon name="back" size={18} /> Payouts
      </Link>
      <PageHead title="New payout" sub="Add everyone, then swipe once to pay them all." />
      <form className="ponew-form" onSubmit={submit} noValidate>
        <div className="ponew-about">
          <div className="field">
            <label htmlFor={`${id}-name`}>What’s it for?</label>
            <input
              id={`${id}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="December wages"
              maxLength={80}
              autoComplete="off"
            />
          </div>
          <div className="field">
            <span className="ponew-label" id={`${id}-in`}>
              Pay in
            </span>
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset can't line up with the box beside it */}
            <div className="seg ponew-in" role="group" aria-labelledby={`${id}-in`}>
              {(['USDC', 'EURC'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={asset === a}
                  onClick={() => setAsset(a)}
                >
                  {a === 'USDC' ? 'Dollars' : 'Euros'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <section className="ponew-who" aria-labelledby={`${id}-who`}>
          <div className="ponew-whohead">
            <div>
              <h2 id={`${id}-who`}>Who to pay</h2>
              <p>Have a list? Copy its rows and paste them in any box below.</p>
            </div>
            <button
              type="button"
              className="btn btn-paper btn-small"
              onClick={() => file.current?.click()}
            >
              <Icon name="upload" size={18} /> Upload a list
            </button>
            <input
              ref={file}
              type="file"
              accept=".csv,.tsv,text/csv,text/plain,text/tab-separated-values"
              className="vh"
              tabIndex={-1}
              aria-hidden="true"
              onChange={pick}
            />
          </div>
          <div className="payee-heads" aria-hidden="true">
            <span>Name</span>
            <span>Address or link</span>
            <span>Amount</span>
          </div>
          <ul className="payees" ref={list}>
            {payees.map((p, i) => (
              <PayeeRow
                key={p.id}
                payee={p}
                like={LIKE[i % LIKE.length] ?? ''}
                own={account}
                sign={sign}
                asset={asset}
                tried={tried && !isBlank(p)}
                alone={payees.length === 1}
                onChange={(next) => setPayees(payees.map((q) => (q.id === p.id ? next : q)))}
                onRemove={() => setPayees(payees.filter((q) => q.id !== p.id))}
                onPaste={(text) => {
                  if (!/[\t\n]/.test(text.trim())) return false
                  fill(text, i)
                  return true
                }}
                onEnter={() => goOn(i)}
              />
            ))}
          </ul>
          <button
            type="button"
            className="ponew-add"
            onClick={add}
            disabled={payees.length >= MAX_PAYEES}
          >
            <Icon name="plus" size={18} /> Add another person
          </button>
        </section>

        <div className="ponew-foot">
          <p className="ponew-total" aria-live="polite">
            <span>{filled.length === 1 ? '1 person' : `${filled.length} people`}</span>
            <strong>
              {sign}
              {units(total)}
            </strong>
          </p>
          <button type="submit" className="btn btn-primary btn-tall" disabled={busy}>
            {busy ? 'Checking…' : 'Check and pay'}
          </button>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : short ? (
            <p className="ponew-short">
              You have ${dollars(balance ?? '0')}.{' '}
              <Link href="/dashboard/add-money">Add money</Link> before you pay them.
            </p>
          ) : (
            <p className="hint">Nothing is paid until you swipe on the next page.</p>
          )}
        </div>
      </form>
    </div>
  )
}
