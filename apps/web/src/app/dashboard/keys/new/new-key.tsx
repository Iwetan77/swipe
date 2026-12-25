'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { AgentSetup } from '@/components/agent-setup'
import { CopyValue } from '@/components/copy'
import { PageHead, useShopBusiness } from '@/components/shell'
import { api, type CreatedKey, type KeyKind } from '@/lib/api'
import { addSpendKey } from '@/lib/wallet'
import { KIND, problemText, useOwnerWallet } from '../owner'

type Period = 'day' | 'week' | 'month'

/** Sensible starting rules per kind; the owner changes any of them. */
const DEFAULTS: Record<KeyKind, { limit: string; period: Period; max: string; ask: string }> = {
  staff: { limit: '50', period: 'day', max: '', ask: '20' },
  agent: { limit: '10', period: 'day', max: '5', ask: '2' },
  card: { limit: '100', period: 'week', max: '25', ask: '' },
}

const NAME_HINT: Record<KeyKind, string> = {
  staff: 'Tunde, deliveries',
  agent: 'Research agent',
  card: 'Market card',
}

type Stage = 'form' | 'saving' | 'passkey' | 'checking' | 'done'

/** Make a key: rules first, then one passkey approval puts it on the account. */
export function NewKey() {
  const business = useShopBusiness()
  const wallet = useOwnerWallet(business.account)
  const router = useRouter()
  const initial = (useSearchParams().get('kind') as KeyKind | null) ?? 'staff'
  const [kind, setKind] = useState<KeyKind>(KIND[initial] ? initial : 'staff')
  const d = DEFAULTS[kind]
  const [name, setName] = useState('')
  const [limit, setLimit] = useState(d.limit)
  const [period, setPeriod] = useState<Period>(d.period)
  const [max, setMax] = useState(d.max)
  const [ask, setAsk] = useState(d.ask)
  const [payees, setPayees] = useState('')
  const [ends, setEnds] = useState('')
  const [stage, setStage] = useState<Stage>('form')
  const [problem, setProblem] = useState<string | null>(null)
  const [made, setMade] = useState<CreatedKey | null>(null)
  /** On the account but not confirmed to Swipe yet. Its secret exists only here, so it is kept. */
  const [half, setHalf] = useState<{ key: CreatedKey; ruleId: number } | null>(null)

  const pickKind = (k: KeyKind) => {
    setKind(k)
    setLimit(DEFAULTS[k].limit)
    setPeriod(DEFAULTS[k].period)
    setMax(DEFAULTS[k].max)
    setAsk(DEFAULTS[k].ask)
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!wallet) return
    setProblem(null)
    const confirm = async (key: CreatedKey, ruleId: number) => {
      setStage('checking')
      await api(`/v1/keys/${key.id}/activate`, { method: 'POST', json: { rule_id: ruleId } })
      setMade(key)
      setStage('done')
    }
    setStage('saving')
    try {
      if (half) return await confirm(half.key, half.ruleId)
      const created = await api<CreatedKey>('/v1/keys', {
        method: 'POST',
        json: {
          name: name.trim() || NAME_HINT[kind],
          kind,
          limit,
          period,
          max_payment: max || undefined,
          approval_over: ask || undefined,
          payees: payees
            .split(/[\s,]+/)
            .map((p) => p.trim())
            .filter(Boolean),
          expires_at: ends ? new Date(`${ends}T23:59:59`).getTime() : undefined,
        },
      })
      setStage('passkey')
      const r = created.install.rules
      const ruleId = await addSpendKey({
        publicKey: created.public_key,
        name: created.name,
        token: created.install.token,
        validUntilLedger: created.install.valid_until_ledger,
        rules: {
          limit: BigInt(r.limit_units),
          periodLedgers: r.period_ledgers,
          maxPayment: BigInt(r.max_payment_units),
          approvalOver: BigInt(r.approval_over_units),
          payees: r.payees,
        },
      })
      setHalf({ key: created, ruleId })
      await confirm(created, ruleId)
    } catch (err) {
      setStage('form')
      setProblem(problemText(err))
    }
  }

  if (stage === 'done' && made)
    return <Made made={made} onDone={() => router.push(`/dashboard/keys/${made.id}`)} />

  const waiting = stage !== 'form'
  // Its rules are on the account now, so the form can't change them.
  const busy = waiting || half !== null
  return (
    <div className="keys keys-newpage">
      <Link href="/dashboard/keys" className="backlink">
        <Icon name="back" size={18} /> Keys
      </Link>
      <PageHead title="New key" sub="Set its rules. Your passkey puts them on the chain." />

      <form className="keys-form panel" onSubmit={submit}>
        <fieldset className="keys-kinds" disabled={busy}>
          <legend className="vh">What kind of key</legend>
          {(['staff', 'agent', 'card'] as const).map((k) => (
            <label key={k} className="keys-kind" data-on={kind === k || undefined}>
              <input
                type="radio"
                name="kind"
                value={k}
                checked={kind === k}
                onChange={() => pickKind(k)}
              />
              <Icon name={KIND[k].icon} size={20} />
              <span>{KIND[k].noun}</span>
            </label>
          ))}
        </fieldset>

        <div className="field">
          <label htmlFor="key-name">Name</label>
          <input
            id="key-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={NAME_HINT[kind]}
            maxLength={60}
            disabled={busy}
          />
        </div>

        <div className="keys-limit">
          <div className="field">
            <label htmlFor="key-limit">Spending limit</label>
            <input
              id="key-limit"
              inputMode="decimal"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              required
              pattern="\d+(\.\d{1,2})?"
              disabled={busy}
            />
          </div>
          <fieldset className="seg keys-period">
            <legend className="vh">Every</legend>
            {(['day', 'week', 'month'] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
                disabled={busy}
              >
                a {p}
              </button>
            ))}
          </fieldset>
        </div>

        <div className="keys-two">
          <div className="field">
            <label htmlFor="key-max">Largest single payment</label>
            <input
              id="key-max"
              inputMode="decimal"
              value={max}
              onChange={(e) => setMax(e.target.value)}
              placeholder="No cap"
              pattern="\d+(\.\d{1,2})?"
              disabled={busy}
            />
          </div>
          <div className="field">
            <label htmlFor="key-ask">Ask me above</label>
            <input
              id="key-ask"
              inputMode="decimal"
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              placeholder="Never ask"
              pattern="\d+(\.\d{1,2})?"
              disabled={busy}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="key-payees">Only pay these addresses</label>
          <textarea
            id="key-payees"
            value={payees}
            onChange={(e) => setPayees(e.target.value)}
            placeholder="Anyone. Or paste addresses (G… or C…), one per line."
            rows={3}
            disabled={busy}
          />
        </div>

        <div className="field">
          <label htmlFor="key-ends">Stops working after</label>
          <input
            id="key-ends"
            type="date"
            value={ends}
            min={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setEnds(e.target.value)}
            disabled={busy}
          />
        </div>

        {problem ? (
          <p className="error" role="alert">
            {problem}
          </p>
        ) : null}

        {wallet === null ? (
          <p className="panel panel-warn">
            Keys go on your account with your passkey. Open Swipe on the device you signed up with.
          </p>
        ) : (
          <button type="submit" className="btn btn-primary btn-block" disabled={waiting || !wallet}>
            {stage === 'saving'
              ? 'Saving…'
              : stage === 'passkey'
                ? 'Approve with your passkey…'
                : stage === 'checking'
                  ? 'Checking the chain…'
                  : half
                    ? 'Finish adding the key'
                    : 'Add key with passkey'}
          </button>
        )}
      </form>
    </div>
  )
}

/** The key is on the account. Its secret is on screen once; Swipe doesn't keep it. */
function Made({ made, onDone }: { made: CreatedKey; onDone: () => void }) {
  const [saved, setSaved] = useState(false)
  return (
    <div className="keys keys-made">
      <section className="keys-made-card">
        <span className="keys-made-badge">
          <Icon name="check" size={20} /> On the account
        </span>
        <h1>{made.name}</h1>
        <p>
          Here is the key's secret. This is the only time you'll see it: Swipe doesn't keep a copy.
          Whoever holds it can spend up to the limit you set, and nothing more.
        </p>
        <CopyValue value={made.secret} label="Key secret" />
        {made.kind === 'agent' ? (
          <div className="keys-use">
            <h2>Give it to your agent</h2>
            <p>
              Paste the setup into your AI app’s MCP settings. Then send it any Swipe link or
              invoice and ask it to pay. Above your ask-me amount, it waits for your swipe.
            </p>
            <AgentSetup secret={made.secret} />
          </div>
        ) : (
          <div className="keys-use">
            <h2>
              {made.kind === 'card' ? 'Keep it like a card number' : 'Hand it over in person'}
            </h2>
            <p>
              Send it through something private, never a group chat. If it ever leaks, freeze the
              key: its next payment fails on the chain.
            </p>
          </div>
        )}
        <label className="keys-saved">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          I've saved the secret somewhere safe
        </label>
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={!saved}
          onClick={onDone}
        >
          Done
        </button>
      </section>
    </div>
  )
}
