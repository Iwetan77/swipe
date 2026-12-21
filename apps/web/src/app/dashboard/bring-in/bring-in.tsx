'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useId, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { PageHead } from '@/components/shell'
import { api, type CctpClaim, type CctpInstructions, SwipeApiError } from '@/lib/api'
import { dollars, shortAddress, txUrl } from '@/lib/format'

const STATUS: Record<CctpClaim['status'], string> = {
  waiting: 'Waiting for Circle',
  minted: 'Arrived',
  refused: 'Not for this account',
}

/** USDC from Base or Ethereum into this business's Stellar account, over Circle's CCTP. */
export function BringIn() {
  const id = useId()
  const [how, setHow] = useState<CctpInstructions | null>(null)
  const [source, setSource] = useState('baseSepolia')
  const [tx, setTx] = useState('')
  const [claims, setClaims] = useState<CctpClaim[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const l = await api<{ data: CctpClaim[] }>('/v1/cctp/claims').catch(() => null)
    if (l) setClaims(l.data)
  }, [])
  useEffect(() => {
    void api<CctpInstructions>('/v1/cctp').then(setHow)
    void load()
  }, [load])

  // While a claim waits for Circle, look again every few seconds.
  const waiting = (claims ?? [])
    .filter((c) => c.status === 'waiting')
    .map((c) => c.id)
    .join(',')
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(async () => {
      for (const cid of waiting.split(','))
        await api<CctpClaim>(`/v1/cctp/claims/${cid}`).catch(() => null)
      void load()
    }, 5000)
    return () => clearInterval(t)
  }, [waiting, load])

  async function claim(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await api<CctpClaim>('/v1/cctp/claims', { method: 'POST', json: { source, tx_hash: tx } })
      setTx('')
      await load()
    } catch (err) {
      setError(err instanceof SwipeApiError ? err.message : 'Swipe could not take that. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const chain = how?.sources.find((s) => s.key === source)

  return (
    <div className="cashout bringin">
      <Link href="/dashboard/payouts" className="backlink">
        <Icon name="back" size={18} /> Payouts
      </Link>
      <PageHead
        title="Bring in USDC"
        sub="From Base or Ethereum to this account with Circle's CCTP: the same USDC, moved, not wrapped."
      />

      <section className="panel bringin-how" aria-label="How to send it">
        <h2>1. Burn it on the other chain</h2>
        <p className="hint">
          From any wallet there, call <span className="mono">depositForBurnWithHook</span> on
          Circle's Token Messenger with these values. A fast transfer lands in seconds, for Circle's
          small fee.
        </p>
        <fieldset className="bringin-from">
          <legend className="vh">From</legend>
          <div className="seg">
            {how?.sources.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-pressed={source === s.key}
                onClick={() => setSource(s.key)}
              >
                {s.name}
              </button>
            ))}
          </div>
        </fieldset>
        {how && chain ? (
          <div className="bringin-values">
            <CopyValue label="Token Messenger" value={chain.token_messenger} />
            <CopyValue label="burnToken (USDC)" value={chain.usdc} />
            <CopyValue label="destinationDomain" value={String(how.destination_domain)} />
            <CopyValue label="minFinalityThreshold" value={String(how.min_finality_threshold)} />
            <CopyValue
              label="mintRecipient"
              value={how.mint_recipient}
              display={shortAddress(how.mint_recipient)}
            />
            <CopyValue
              label="destinationCaller"
              value={how.destination_caller}
              display={shortAddress(how.destination_caller)}
            />
            <CopyValue
              label="hookData"
              value={how.hook_data}
              display={shortAddress(how.hook_data)}
            />
          </div>
        ) : (
          <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
        )}
        <p className="hint">
          The hook names this account ({how ? shortAddress(how.recipient) : '…'}). Circle's
          forwarder on Stellar pays it in the same transaction as the mint.
        </p>
      </section>

      <form className="panel cashout-form" onSubmit={claim}>
        <h2 className="bringin-h2">2. Tell Swipe the burn</h2>
        <div className="field">
          <label htmlFor={`${id}-tx`}>Burn transaction on {chain?.name ?? 'the other chain'}</label>
          <input
            id={`${id}-tx`}
            className="mono"
            value={tx}
            onChange={(e) => setTx(e.target.value.trim())}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="btn btn-primary btn-block"
          disabled={busy || !/^0x[0-9a-fA-F]{64}$/.test(tx)}
        >
          {busy ? 'Checking…' : 'Bring it in'}
        </button>
        <p className="hint">
          Swipe waits for Circle's attestation, checks the burn pays this account, then mints it on
          Stellar and pays the network fee.
        </p>
      </form>

      <section className="cashout-list" aria-label="Brought in">
        <h2>Brought in</h2>
        {claims === null ? (
          <div className="list-loading" role="status" aria-busy="true" aria-label="Loading" />
        ) : claims.length === 0 ? (
          <p className="hint">Nothing brought in yet.</p>
        ) : (
          <ol className="rows">
            {claims.map((c) => (
              <li key={c.id} className="row-item">
                <div
                  className="row cashout-row"
                  data-state={c.status === 'minted' ? 'paid' : c.status}
                >
                  <span className="row-icon">
                    <Icon name={c.status === 'minted' ? 'check' : 'swap'} size={18} />
                  </span>
                  <span className="row-text">
                    <span className="row-title">From {c.source_name}</span>
                    <span className="row-sub">
                      {STATUS[c.status]}
                      {c.problem ? ` · ${c.problem}` : ''}
                    </span>
                  </span>
                  <span className="row-amount">{c.amount ? `+$${dollars(c.amount)}` : '—'}</span>
                  {c.mint_tx ? (
                    <a
                      className="row-go"
                      href={txUrl(c.mint_tx)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="See the mint on the chain"
                    >
                      <Icon name="external" size={16} />
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
