'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { useShopBusiness } from '@/components/shell'
import { SwipeToPay } from '@/components/swipe'
import { api, type PreparedCall, type SpendKey } from '@/lib/api'
import { dollars, shortAddress } from '@/lib/format'
import { removeSpendKey, signAndSend } from '@/lib/wallet'
import { used } from '../keys'
import { KIND, PERIOD, PERIOD_WORD, problemText, useOwnerWallet } from '../owner'

/** One key: what it has left, its rules as the chain holds them, and a swipe to freeze it. */
export function KeyDetail({ id }: { id: string }) {
  const business = useShopBusiness()
  const wallet = useOwnerWallet(business.account)
  const [key, setKey] = useState<SpendKey | null>(null)
  const [allFrozen, setAllFrozen] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)

  const load = useCallback(async () => {
    try {
      const [k, list] = await Promise.all([
        api<SpendKey>(`/v1/keys/${id}`),
        api<{ all_frozen: boolean }>('/v1/keys'),
      ])
      setKey(k)
      setAllFrozen(list.all_frozen)
    } catch (err) {
      setProblem(problemText(err))
    }
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  if (!key) {
    return problem ? (
      <p className="error" role="alert">
        {problem}
      </p>
    ) : (
      <div className="list-loading" role="status" aria-label="Loading the key" />
    )
  }

  const frozen = Boolean(key.chain?.frozen)
  const expired = key.expires_at !== null && new Date(key.expires_at) < new Date()
  const left = key.chain ? dollars(key.chain.left) : dollars(key.rules.limit)
  const [whole, cents = '00'] = left.includes('.') ? left.split('.') : [left, '00']

  const toggle = async () => {
    if (!wallet) return
    setPhase('busy')
    setProblem(null)
    try {
      const call = await api<PreparedCall>(`/v1/keys/${id}/actions`, {
        method: 'POST',
        json: { action: frozen ? 'unfreeze' : 'freeze' },
      })
      await signAndSend(wallet, call)
      setPhase('done')
      setTimeout(() => {
        setPhase('idle')
        load()
      }, 900)
    } catch (err) {
      setPhase('idle')
      setProblem(problemText(err))
    }
  }

  const remove = async () => {
    if (!wallet || key.rule_id === null) return
    if (!window.confirm(`Remove ${key.name} for good? Its secret will never work again.`)) return
    setRemoving(true)
    setProblem(null)
    try {
      await removeSpendKey(key.rule_id)
      await api(`/v1/keys/${id}/sync`, { method: 'POST', json: {} })
      await load()
    } catch (err) {
      setProblem(problemText(err))
    } finally {
      setRemoving(false)
    }
  }

  return (
    <div className="keys keydetail">
      <Link href="/dashboard/keys" className="backlink">
        <Icon name="back" size={18} /> Keys
      </Link>

      <section
        className="keyhero"
        data-frozen={frozen || allFrozen || undefined}
        data-kind={key.kind}
        aria-label={`${key.name}, ${KIND[key.kind].noun}`}
      >
        <div className="keyhero-top">
          <span className="keyhero-kind">
            <Icon name={KIND[key.kind].icon} size={16} /> {KIND[key.kind].noun}
          </span>
          {key.status === 'removed' ? (
            <span className="chip">Removed</span>
          ) : frozen || allFrozen ? (
            <span className="chip keyhero-chip-frozen">
              <Icon name="lock" size={14} /> Frozen
            </span>
          ) : expired ? (
            <span className="chip">Expired</span>
          ) : key.status === 'pending' ? (
            <span className="chip chip-wait">Not on the account</span>
          ) : null}
        </div>
        <h1>{key.name}</h1>
        <p className="keyhero-amount">
          <span className="keyhero-sign">$</span>
          {whole}
          <span className="keyhero-cents">.{cents}</span>
        </p>
        <p className="keyhero-sub">
          left {PERIOD_WORD[key.rules.period]} of ${dollars(key.chain?.limit ?? key.rules.limit)}
        </p>
        <span className="keyhero-meter" aria-hidden="true">
          <span style={{ width: `${used(key) * 100}%` }} />
        </span>
      </section>

      {problem ? (
        <p className="error" role="alert">
          {problem}
        </p>
      ) : null}

      {key.status === 'active' ? (
        wallet === null ? (
          <p className="panel panel-warn">
            Freeze and remove keys from the device that holds your passkey.
          </p>
        ) : (
          <div className="keydetail-freeze">
            <SwipeToPay
              label={frozen ? 'Unfreeze key' : 'Freeze key'}
              hint={frozen ? 'Let go to unfreeze' : 'Let go to freeze'}
              verb={frozen ? 'unfreeze this key' : 'freeze this key'}
              busyLabel={frozen ? 'Unfreezing…' : 'Freezing on the chain…'}
              doneLabel={frozen ? 'It can pay again' : 'Frozen. Its next payment fails.'}
              phase={phase}
              tone={frozen ? undefined : 'ink'}
              disabled={!wallet}
              onCommit={toggle}
            />
            {allFrozen ? (
              <p className="keys-quiet">
                Every key on the account is frozen too. Lift that on the Keys page.
              </p>
            ) : null}
          </div>
        )
      ) : null}

      <section className="panel">
        <h2>Rules on the chain</h2>
        <dl className="facts-grid">
          <div>
            <dt>Limit</dt>
            <dd>
              ${dollars(key.chain?.limit ?? key.rules.limit)} {PERIOD[key.rules.period]}
            </dd>
          </div>
          <div>
            <dt>Largest payment</dt>
            <dd>
              {(key.chain?.max_payment ?? key.rules.max_payment)
                ? `$${dollars(key.chain?.max_payment ?? key.rules.max_payment ?? '0')}`
                : 'No cap'}
            </dd>
          </div>
          <div>
            <dt>Asks you above</dt>
            <dd>
              {(key.chain?.approval_over ?? key.rules.approval_over)
                ? `$${dollars(key.chain?.approval_over ?? key.rules.approval_over ?? '0')}`
                : 'Never asks'}
            </dd>
          </div>
          <div>
            <dt>Pays in</dt>
            <dd>{key.asset === 'USDC' ? 'Dollars (USDC)' : 'Euros (EURC)'}</dd>
          </div>
          <div>
            <dt>Stops working</dt>
            <dd>
              {key.expires_at
                ? new Date(key.expires_at).toLocaleDateString('en-GB', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })
                : 'Never'}
            </dd>
          </div>
          <div>
            <dt>Rule on the account</dt>
            <dd>{key.rule_id === null ? 'None yet' : `#${key.rule_id}`}</dd>
          </div>
        </dl>
        <h3 className="keydetail-sub">Can pay</h3>
        {(key.chain?.payees ?? key.rules.payees).length ? (
          <ul className="keydetail-payees">
            {(key.chain?.payees ?? key.rules.payees).map((p) => (
              <li key={p} className="mono">
                {shortAddress(p)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="keys-quiet">Anyone.</p>
        )}
        {key.chain?.approvals.length ? (
          <>
            <h3 className="keydetail-sub">Approved, not used yet</h3>
            <ul className="keydetail-payees">
              {key.chain.approvals.map((a) => (
                <li key={`${a.to}-${a.amount}`}>
                  ${dollars(a.amount)} to <span className="mono">{shortAddress(a.to)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      {key.kind === 'agent' && key.status === 'active' ? (
        <section className="panel keydetail-agent">
          <h2>Connect your agent</h2>
          <p>
            The agent signs with the key's secret, which only it holds. It pays x402 endpoints from
            your account, inside these rules.
          </p>
          <CopyValue value={key.public_key} label="Key" display={shortAddress(key.public_key)} />
          <pre className="mono">{'SWIPE_KEY=S… npx swipe pay https://api.example.com/report'}</pre>
        </section>
      ) : null}

      {key.status === 'active' && wallet ? (
        <button
          type="button"
          className="btn btn-quiet btn-small keydetail-remove"
          onClick={remove}
          disabled={removing}
        >
          <Icon name="trash" size={16} /> {removing ? 'Removing…' : 'Remove key for good'}
        </button>
      ) : null}
    </div>
  )
}
