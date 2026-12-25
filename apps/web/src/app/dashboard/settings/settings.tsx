'use client'

import { Icon } from '@swipe/ui'
import { useCallback, useEffect, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { Moon, Sun } from '@/components/icons'
import { PageHead, useShopBusiness } from '@/components/shell'
import { accountUrl } from '@/lib/format'
import { type Look, lookNow, setLook } from '@/lib/look'

type NetworkName = 'testnet' | 'mainnet'

interface NetworkStatus {
  name: NetworkName
  ready: boolean
  reason?: string
  signed_in: boolean
}

const ABOUT: Record<NetworkName, { title: string; line: string }> = {
  testnet: {
    title: 'Testnet',
    line: 'Test dollars with no value. New accounts are funded for you, so anyone can try it.',
  },
  mainnet: {
    title: 'Mainnet',
    line: "Real dollars. Swipe's contracts and the smart-account kit are not audited yet: keep amounts small.",
  },
}

export function Settings() {
  const business = useShopBusiness()
  const [current, setCurrent] = useState<NetworkName | null>(null)
  const [networks, setNetworks] = useState<NetworkStatus[] | null>(null)
  const [confirming, setConfirming] = useState<NetworkName | null>(null)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/network', { cache: 'no-store' })
    const body = (await res.json()) as { current: NetworkName; networks: NetworkStatus[] }
    setCurrent(body.current)
    setNetworks(body.networks)
  }, [])

  useEffect(() => {
    load().catch(() => setError('Could not check the networks. Try again in a moment.'))
  }, [load])

  async function switchTo(name: NetworkName) {
    setSwitching(true)
    setError(null)
    try {
      const res = await fetch('/api/network', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ network: name }),
      })
      const body = (await res.json()) as {
        signed_in?: boolean
        error?: { message?: string }
      }
      if (!res.ok) throw new Error(body.error?.message ?? 'That network cannot be used yet.')
      // A full load, so every part of the page picks up the new network's chain settings.
      window.location.assign(body.signed_in ? '/dashboard' : '/start')
    } catch (err) {
      setError((err as Error).message)
      setSwitching(false)
      setConfirming(null)
      void load()
    }
  }

  const choose = (n: NetworkStatus) => {
    if (!n.ready || n.name === current || switching) return
    // Moving to real money is said out loud first; going back to test dollars is not.
    if (n.name === 'mainnet') setConfirming('mainnet')
    else void switchTo(n.name)
  }

  return (
    <div className="settings">
      <PageHead title="Settings" sub="Your business, and how Swipe looks and runs." />

      <section className="panel" aria-labelledby="settings-business">
        <h2 id="settings-business">Business</h2>
        <dl className="facts-grid">
          <div>
            <dt>Name</dt>
            <dd>{business.name}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{business.activated ? 'Active' : 'Not activated yet'}</dd>
          </div>
        </dl>
        <CopyValue label="Your Swipe account" value={business.account} />
        <p className="settings-account">
          <span className="dot-ok" aria-hidden="true" />
          {business.activated
            ? 'Swipe can issue invoices for this account. It cannot move your money.'
            : 'Swipe cannot issue invoices yet. Finish setting up.'}
        </p>
        <a
          className="textlink"
          href={accountUrl(business.account)}
          target="_blank"
          rel="noreferrer"
        >
          See the account on the network <Icon name="external" size={14} />
        </a>
      </section>

      <LookPicker />

      <section className="settings-net" aria-labelledby="settings-network">
        <h2 id="settings-network" className="settings-section">
          Network
        </h2>
        <p className="settings-quiet">
          The switch is for this browser. A business lives on one network, so the other one has its
          own. Payment links always open on the network they were made on.
        </p>

        {networks === null ? (
          error ? null : (
            <div className="list-loading" role="status" aria-label="Checking networks" />
          )
        ) : (
          <ul className="rows">
            {networks.map((n) => {
              const on = n.name === current
              return (
                <li key={n.name} className="row-item">
                  <button
                    type="button"
                    className="row settings-net-row"
                    aria-pressed={on}
                    disabled={!n.ready || switching}
                    data-ready={n.ready || undefined}
                    onClick={() => choose(n)}
                  >
                    <span className="settings-dot" aria-hidden="true" />
                    <span className="row-text">
                      <span className="row-title">{ABOUT[n.name].title}</span>
                      <span className="row-sub">{ABOUT[n.name].line}</span>
                      {!n.ready && n.reason ? (
                        <span className="settings-why">{n.reason}</span>
                      ) : null}
                    </span>
                    {on ? (
                      <span className="chip settings-chip-on">In use</span>
                    ) : n.ready ? (
                      <span className="settings-go">
                        Switch
                        <Icon name="chevron" size={16} />
                      </span>
                    ) : (
                      <span className="chip">Not set up</span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {confirming === 'mainnet' ? (
          <div
            className="panel panel-warn settings-confirm"
            role="alertdialog"
            aria-labelledby="settings-confirm-title"
          >
            <h2 id="settings-confirm-title">Switch this browser to mainnet?</h2>
            <p>
              Payments on mainnet move real dollars. Your testnet business and its payments stay on
              testnet; you can come back to it here.
            </p>
            <div className="settings-confirm-actions">
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={switching}
                onClick={() => void switchTo('mainnet')}
              >
                {switching ? 'Switching…' : 'Switch to mainnet'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={switching}
                onClick={() => setConfirming(null)}
              >
                Stay on testnet
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  )
}

/** Light or dark, for this phone or computer. It changes the moment it's pressed. */
function LookPicker() {
  const [look, set] = useState<Look | null>(null)
  useEffect(() => set(lookNow()), [])
  return (
    <section className="panel settings-look" aria-labelledby="settings-look">
      <div>
        <h2 id="settings-look">Look</h2>
        <p className="settings-quiet">Saved on this device.</p>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: two buttons in a row, not a form */}
      <div className="seg" role="group" aria-labelledby="settings-look">
        {(['light', 'dark'] as const).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={look === l}
            onClick={() => {
              setLook(l)
              set(l)
            }}
          >
            {l === 'light' ? <Sun /> : <Moon />}
            {l === 'light' ? 'Light' : 'Dark'}
          </button>
        ))}
      </div>
    </section>
  )
}
