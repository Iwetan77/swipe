'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { Check, Fingerprint } from '@/components/icons'
import { SwipeMark } from '@/components/swipe-mark'
import { api, SwipeApiError } from '@/lib/api'
import { NotChecked } from '@/lib/focus'
import { shortAddress } from '@/lib/format'
import { useBusiness } from '@/lib/session'
import { addInvoicingKey, connectAccount, createShopWallet, type Wallet } from '@/lib/wallet'
import './start.css'

type Unfinished = { account: string; invoicing_key: string }
type Step = 'name' | 'account' | 'invoicing' | 'done'

export function Start() {
  const router = useRouter()
  /** Someone came from the Developers page for a key, so that is where they go back to. */
  const [forKeys, setForKeys] = useState(false)
  useEffect(
    () => setForKeys(new URLSearchParams(window.location.search).get('for') === 'developers'),
    [],
  )
  const existing = useBusiness()
  const [name, setName] = useState('')
  const [step, setStep] = useState<Step>('name')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState<string | null>(null)
  const [account, setAccount] = useState<string | null>(null)
  const [signInKey, setSignInKey] = useState('')
  /** The account made on a try that then failed, so trying again doesn't make another. */
  const wallet = useRef<Wallet | null>(null)
  /** Opened, but Swipe can't issue invoices for it yet: only the last approval is missing. */
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null)
  useEffect(() => {
    if (!existing || existing.activated) return
    setUnfinished(existing)
    setName(existing.name)
    setAccount(existing.account)
    setStep('invoicing')
  }, [existing])

  // Typed before this script loaded: the box has it, the page doesn't know yet.
  const typedEarly = useCallback((el: HTMLInputElement | null) => {
    if (el?.value) setName((n) => n || el.value)
  }, [])

  async function setUp(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setError(null)
    try {
      if (unfinished) {
        setBusy('Opening your business account…')
        await connectAccount(unfinished.account)
        return await finish(unfinished)
      }
      setStep('account')
      setBusy('Use your fingerprint or face to make the business account…')
      wallet.current ??= await createShopWallet(name.trim())
      const { contractId } = wallet.current
      setAccount(contractId)

      setBusy('Registering your business…')
      const res = await fetch('/api/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), account: contractId }),
      })
      const reg = (await res.json()) as {
        api_key?: string
        invoicing_key?: { public_key: string }
        error?: { message?: string }
      }
      if (!res.ok || !reg.invoicing_key)
        throw new Error(reg.error?.message ?? 'Could not register.')
      setApiKey(reg.api_key ?? null)

      const left = { account: contractId, invoicing_key: reg.invoicing_key.public_key }
      setUnfinished(left)
      await finish(left)
    } catch (err) {
      setError(message(err))
      setStep((s) => (s === 'account' ? 'name' : s))
    } finally {
      setBusy(null)
    }
  }

  /** The last approval, on a business that is open already. */
  async function finish({ invoicing_key }: Unfinished) {
    setStep('invoicing')
    setBusy('Approve once more so Swipe can issue invoices for you…')
    const ruleId = await addInvoicingKey(invoicing_key)
    setBusy('Checking it on the network…')
    await api('/v1/business/activate', { method: 'POST', json: { rule_id: ruleId } })
    setStep('done')
  }

  async function signIn(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const res = await fetch('/api/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: signInKey.trim() }),
    })
    if (res.ok) router.push(forKeys ? '/developers' : '/dashboard')
    else setError('That key is not a Swipe business key.')
  }

  return (
    <div className="start">
      <header className="start-head">
        <Link href="/" aria-label="Swipe home">
          <SwipeMark />
        </Link>
      </header>
      <main className="start-main">
        {existing && step === 'name' ? (
          <section className="start-panel">
            <h1>You are set up as {existing.name}.</h1>
            <div className="start-row">
              <Link className="btn btn-primary" href="/charge">
                Take a payment
              </Link>
              <Link className="btn btn-quiet" href="/dashboard">
                See payments
              </Link>
            </div>
          </section>
        ) : step === 'done' ? (
          <section className="start-panel">
            <h1>You’re ready to take payments.</h1>
            <p>
              Account <span className="mono">{account ? shortAddress(account) : ''}</span> takes
              dollars now. Swipe can issue invoices for it, and nothing else: moving money always
              needs your passkey.
            </p>
            {apiKey ? (
              <div className="start-key">
                <p className="start-key-note">
                  Your secret API key, for developers. Shown once; keep it private.
                </p>
                <CopyValue label="Secret key" value={apiKey} display={`${apiKey.slice(0, 12)}…`} />
              </div>
            ) : null}
            <Link className="btn btn-primary btn-block" href={forKeys ? '/developers' : '/charge'}>
              {forKeys ? 'Get your app’s key' : 'Take a payment'}
            </Link>
          </section>
        ) : (
          <section className="start-panel">
            <h1>Take dollars at your counter.</h1>
            <p>
              A business account that opens with your fingerprint or face. No card machine, and
              Swipe pays every fee.
            </p>
            <ol className="steps">
              <li data-state={stepState(step, 'account')}>
                <span className="step-mark">
                  {stepState(step, 'account') === 'done' ? <Check size={16} /> : '1'}
                </span>
                Make the business account with a passkey
              </li>
              <li data-state={stepState(step, 'invoicing')}>
                <span className="step-mark">
                  {stepState(step, 'invoicing') === 'done' ? <Check size={16} /> : '2'}
                </span>
                Let Swipe issue invoices (it can never move money)
              </li>
            </ol>
            <form onSubmit={setUp} className="start-form">
              <label className="field">
                <span>Business name</span>
                <input
                  ref={typedEarly}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ada's Bakery"
                  autoComplete="organization"
                  maxLength={80}
                  required
                  disabled={Boolean(busy || unfinished)}
                />
              </label>
              <button
                type="submit"
                className="btn btn-primary btn-block"
                disabled={!name.trim() || Boolean(busy)}
              >
                <Fingerprint size={22} />
                {busy ? 'Working…' : unfinished ? 'Finish setting up' : 'Make my business account'}
              </button>
              <p className="start-busy" aria-live="polite">
                {busy}
              </p>
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
            </form>
            <details className="start-signin">
              <summary>Already have a Swipe business key?</summary>
              <form onSubmit={signIn} className="start-form">
                <label className="field">
                  <span>Secret key</span>
                  <input
                    value={signInKey}
                    onChange={(e) => setSignInKey(e.target.value)}
                    placeholder="sk_…"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <button
                  type="submit"
                  className="btn btn-quiet btn-block"
                  disabled={!signInKey.trim()}
                >
                  Sign in
                </button>
              </form>
            </details>
          </section>
        )}
      </main>
    </div>
  )
}

const order: Step[] = ['name', 'account', 'invoicing', 'done']
function stepState(current: Step, step: Step) {
  const c = order.indexOf(current)
  const s = order.indexOf(step)
  return c > s ? 'done' : c === s ? 'active' : 'todo'
}

function message(err: unknown) {
  if (err instanceof SwipeApiError || err instanceof NotChecked) return err.message
  const m = err instanceof Error ? err.message : String(err)
  // Libraries talk about addresses and indexers. A person gets words they can use.
  if (!m || m.length > 140 || /[CG][A-Z2-7]{55}|XDR|RPC/.test(m)) {
    console.warn(err)
    return 'Something went wrong on our side. Nothing was taken. Try again.'
  }
  return m
}
