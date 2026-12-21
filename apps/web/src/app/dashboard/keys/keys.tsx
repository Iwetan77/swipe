'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { PageHead, useShopBusiness } from '@/components/shell'
import { SwipeToPay } from '@/components/swipe'
import { type ApprovalRequest, api, type PreparedCall, type SpendKey } from '@/lib/api'
import { dollars, shortAddress } from '@/lib/format'
import { useEvents } from '@/lib/session'
import { signAndSend, type Wallet } from '@/lib/wallet'
import { KIND, PERIOD, PERIOD_WORD, problemText, useOwnerWallet } from './owner'

type KeyList = { all_frozen: boolean; data: SpendKey[] }

/** How much of its limit a key has used this period, 0 to 1. */
export function used(k: SpendKey): number {
  if (!k.chain) return 0
  const limit = Number(k.chain.limit)
  return limit > 0 ? Math.min(1, Number(k.chain.spent) / limit) : 0
}

/** One line on where a key stands. */
export function standing(k: SpendKey, allFrozen = false): string {
  if (k.status === 'pending') return 'Not on the account yet'
  if (!k.chain) return 'Checking the chain…'
  if (allFrozen) return 'Frozen with every key'
  if (k.chain.frozen) return 'Frozen'
  if (k.expires_at && new Date(k.expires_at) < new Date()) return 'Expired'
  return `$${dollars(k.chain.left)} left ${PERIOD_WORD[k.rules.period]}`
}

/**
 * Who can spend the business's dollars besides the owner: staff, agents and cards, each with
 * limits the chain enforces. Requests above a key's threshold wait here for a swipe.
 */
export function Keys() {
  const business = useShopBusiness()
  const wallet = useOwnerWallet(business.account)
  const [list, setList] = useState<KeyList | null>(null)
  const [asks, setAsks] = useState<ApprovalRequest[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [keys, pending] = await Promise.all([
        api<KeyList>('/v1/keys'),
        api<{ data: ApprovalRequest[] }>('/v1/approval_requests?status=pending'),
      ])
      setList(keys)
      setAsks(pending.data)
    } catch (err) {
      setProblem(problemText(err))
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const onEvent = useCallback(
    (type: string) => {
      if (type.startsWith('approval_request.')) load()
    },
    [load],
  )
  useEvents(onEvent, true)

  const live = list?.data.filter((k) => k.status !== 'removed') ?? []

  return (
    <div className="keys">
      <PageHead
        title="Keys"
        sub="Who else can spend your dollars, and how much. The chain holds every limit."
      >
        <Link href="/dashboard/keys/new" className="btn btn-primary btn-small">
          <Icon name="plus" size={18} /> New key
        </Link>
      </PageHead>

      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}

      {asks.length ? (
        <section className="keys-asks" aria-label="Waiting for you">
          <h2 className="keys-section">Waiting for you</h2>
          {asks.map((a) => (
            <Ask key={a.id} ask={a} wallet={wallet} onDone={load} />
          ))}
        </section>
      ) : null}

      <div className="keys-new">
        {(['staff', 'agent', 'card'] as const).map((kind) => (
          <Link key={kind} href={`/dashboard/keys/new?kind=${kind}`} className="keys-tile">
            <span className="keys-tile-icon" data-kind={kind}>
              <Icon name={KIND[kind].icon} size={22} />
            </span>
            <span className="keys-tile-text">
              <strong>{KIND[kind].noun}</strong>
              <span>{KIND[kind].sub}</span>
            </span>
            <span className="keys-tile-plus" aria-hidden="true">
              <Icon name="plus" size={18} />
            </span>
          </Link>
        ))}
      </div>

      <h2 className="keys-section">On the account</h2>
      {list === null ? (
        <div className="list-loading" role="status" aria-label="Loading keys" />
      ) : (
        <ul className="rows">
          <li className="row-item">
            <div className="row keys-you">
              <span className="row-icon">
                <Icon name="face" size={18} />
              </span>
              <span className="row-text">
                <span className="row-title">Your passkey</span>
                <span className="row-sub">Everything. Only you hold it.</span>
              </span>
              <span className="chip">You</span>
            </div>
          </li>
          {live.map((k) => (
            <KeyRow key={k.id} k={k} allFrozen={list.all_frozen} />
          ))}
        </ul>
      )}
      {list && live.length === 0 ? (
        <p className="keys-quiet">Only your passkey can spend from this account right now.</p>
      ) : null}

      {list && live.some((k) => k.status === 'active') ? (
        <FreezeAll frozen={list.all_frozen} wallet={wallet} onDone={load} />
      ) : null}

      <section className="keys-how" aria-label="How keys work">
        <h2 className="keys-section">How keys work</h2>
        <ul>
          <li>
            <Icon name="shield" size={20} />
            <span>
              <strong>The chain holds the limit</strong>
              Each key can pay in one currency, up to its limit each period, only to the payees you
              pick, until its end date. Swipe can't raise it, and neither can a leaked key.
            </span>
          </li>
          <li>
            <Icon name="bell" size={20} />
            <span>
              <strong>Big payments wait for you</strong>
              Above the amount you set, a key asks first. Swipe to approve that one payment; it
              works once, for that payee and amount.
            </span>
          </li>
          <li>
            <Icon name="lock" size={20} />
            <span>
              <strong>Freeze in one swipe</strong>A frozen key's next payment fails on the chain.
              Freeze one key, or every key at once if a phone goes missing.
            </span>
          </li>
        </ul>
      </section>
    </div>
  )
}

function KeyRow({ k, allFrozen }: { k: SpendKey; allFrozen: boolean }) {
  const frozen = allFrozen || k.chain?.frozen
  return (
    <li className="row-item">
      <Link
        href={`/dashboard/keys/${k.id}`}
        className="row keys-row"
        data-frozen={frozen || undefined}
        data-pending={k.status === 'pending' || undefined}
      >
        <span className="row-icon" data-kind={k.kind}>
          <Icon name={frozen ? 'lock' : KIND[k.kind].icon} size={18} />
        </span>
        <span className="row-text">
          <span className="row-title">{k.name}</span>
          <span className="row-sub">{standing(k, allFrozen)}</span>
          {k.chain ? (
            <span className="keys-meter" aria-hidden="true">
              <span style={{ width: `${used(k) * 100}%` }} />
            </span>
          ) : null}
        </span>
        <span className="keys-row-limit">
          ${dollars(k.rules.limit)}
          <span>{PERIOD[k.rules.period]}</span>
        </span>
        <span className="row-go" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </Link>
    </li>
  )
}

/** A key asking for one payment: swipe to approve it on-chain, or decline. */
function Ask({
  ask,
  wallet,
  onDone,
}: {
  ask: ApprovalRequest
  wallet: Wallet | null | undefined
  onDone: () => void
}) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [problem, setProblem] = useState<string | null>(null)

  const approve = async () => {
    if (!wallet) return
    setPhase('busy')
    setProblem(null)
    try {
      const call = await api<PreparedCall>(`/v1/approval_requests/${ask.id}/prepare`, {
        method: 'POST',
        json: {},
      })
      const hash = await signAndSend(wallet, call)
      await api(`/v1/approval_requests/${ask.id}/confirm`, { method: 'POST', json: { hash } })
      setPhase('done')
      setTimeout(onDone, 900)
    } catch (err) {
      setPhase('idle')
      setProblem(problemText(err))
    }
  }

  const decline = async () => {
    try {
      await api(`/v1/approval_requests/${ask.id}/decline`, { method: 'POST', json: {} })
      onDone()
    } catch (err) {
      setProblem(problemText(err))
    }
  }

  return (
    <article className="keys-ask">
      <div className="keys-ask-top">
        <span className="keys-ask-who">
          <Icon name={KIND[ask.key.kind].icon} size={18} />
          {ask.key.name} asks to pay
        </span>
        <span className="keys-ask-amount">${dollars(ask.amount)}</span>
      </div>
      <p className="keys-ask-to">
        to <span className="mono">{shortAddress(ask.to)}</span>
        {ask.note ? <> for “{ask.note}”</> : null}
      </p>
      {wallet === null ? (
        <p className="keys-quiet">Approve from the device that holds your passkey.</p>
      ) : (
        <SwipeToPay
          label={`Approve $${dollars(ask.amount)}`}
          hint="Let go to approve"
          verb="approve this payment"
          busyLabel="Approving on the chain…"
          doneLabel="Approved. It can pay once."
          phase={phase}
          disabled={!wallet}
          onCommit={approve}
        />
      )}
      <div className="keys-ask-foot">
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={decline}
          disabled={phase !== 'idle'}
        >
          Decline
        </button>
      </div>
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
    </article>
  )
}

/** One switch for every key on the account: a lost phone, a leak, a bad day. */
function FreezeAll({
  frozen,
  wallet,
  onDone,
}: {
  frozen: boolean
  wallet: Wallet | null | undefined
  onDone: () => void
}) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [problem, setProblem] = useState<string | null>(null)

  const go = async () => {
    if (!wallet) return
    setPhase('busy')
    setProblem(null)
    try {
      const call = await api<PreparedCall>('/v1/keys/freeze_all', {
        method: 'POST',
        json: { frozen: !frozen },
      })
      await signAndSend(wallet, call)
      setPhase('done')
      setTimeout(() => {
        setPhase('idle')
        onDone()
      }, 900)
    } catch (err) {
      setPhase('idle')
      setProblem(problemText(err))
    }
  }

  return (
    <section className="keys-freezeall" data-frozen={frozen || undefined} aria-label="Every key">
      <div>
        <h2>{frozen ? 'Every key is frozen' : 'Freeze every key'}</h2>
        <p>
          {frozen
            ? 'No key can pay until you lift this. Keys you froze one by one stay frozen.'
            : 'Stops every staff, agent and card key at once. Your passkey still works.'}
        </p>
      </div>
      {wallet === null ? (
        <p className="keys-quiet">Use the device that holds your passkey.</p>
      ) : (
        <SwipeToPay
          label={frozen ? 'Unfreeze all' : 'Freeze all'}
          hint={frozen ? 'Let go to unfreeze' : 'Let go to freeze'}
          verb={frozen ? 'unfreeze every key' : 'freeze every key'}
          busyLabel={frozen ? 'Unfreezing…' : 'Freezing on the chain…'}
          doneLabel={frozen ? 'Keys can pay again' : 'Every key is frozen'}
          phase={phase}
          tone="ink"
          disabled={!wallet}
          onCommit={go}
        />
      )}
      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}
    </section>
  )
}
