'use client'

import { Odometer } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AddMoney } from '@/components/add-money'
import { RechargeCard } from '@/components/card'
import { CoinBurst } from '@/components/coin-burst'
import { Fingerprint } from '@/components/icons'
import { ReceiveMoney } from '@/components/receive-money'
import { SwipeMark } from '@/components/swipe-mark'
import { Withdraw } from '@/components/withdraw'
import { api, SwipeApiError } from '@/lib/api'
import { NotLooking } from '@/lib/focus'
import { dollars } from '@/lib/format'
import { connectAccount, createWallet, savedWallet } from '@/lib/wallet'
import './wallet.css'

type Tab = 'add' | 'out' | 'receive'
const DO: Record<Tab, string> = { add: 'Add money', out: 'Where to?', receive: 'Get money' }

/** A person's own Swipe account on this device: what's in it, and adding, taking out or getting more. */
export function WalletPage() {
  const [account, setAccount] = useState<string | null | undefined>(undefined)
  const [balance, setBalance] = useState<string | null>(null)
  const [landed, setLanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [tab, setTab] = useState<Tab>('add')
  const [to, setTo] = useState('')

  useEffect(() => {
    setAccount(savedWallet()?.contractId ?? null)
    // Opened from someone's Receive code: they are who to send to.
    const asked = new URLSearchParams(location.search)
    if (asked.get('do') === 'withdraw') setTab('out')
    const theirs = asked.get('to')
    if (theirs) {
      setTo(theirs)
      setTab('out')
    }
  }, [])

  // Money landed, however it came: the balance rolls up to it and the coins go off together.
  const held = useRef<bigint | null>(null)
  const asked = useRef(0)
  const heard = useRef(0)
  const look = useCallback(async () => {
    if (!account) return
    const turn = ++asked.current
    const b = await api<{ amount: string; units: string }>(`/v1/accounts/${account}/balance`).catch(
      () => null,
    )
    // An answer overtaken by a later one is old news.
    if (!b || turn < heard.current) return
    heard.current = turn
    const had = held.current
    held.current = BigInt(b.units)
    setBalance(b.amount)
    if (had !== null && held.current > had) setLanded(true)
  }, [account])
  useEffect(() => {
    void look()
    const t = setInterval(look, 5000)
    return () => clearInterval(t)
  }, [look])

  useEffect(() => {
    if (!landed) return
    // On a small phone the balance may be off the top by now.
    const card = document.querySelector('.wallet .rcard')
    if (card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'center' })
    // Ready for the next one: the burst goes off when this turns true.
    const t = setTimeout(() => setLanded(false), 3000)
    return () => clearTimeout(t)
  }, [landed])

  async function make() {
    setBusy(true)
    setError(null)
    try {
      setAccount((await createWallet('Swipe account')).contractId)
    } catch (err) {
      const m = (err as Error).message
      setError(
        /NotAllowed|abort|cancel/i.test(`${(err as Error).name} ${m}`)
          ? 'The passkey request was cancelled. Try again when ready.'
          : err instanceof SwipeApiError
            ? m
            : err instanceof NotLooking
              ? m
              : 'Your account was not made. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="wallet">
      <header className="wallet-head">
        <Link href="/" aria-label="Swipe home">
          <SwipeMark />
        </Link>
      </header>
      {account === null ? (
        <section className="wallet-new">
          <Fingerprint size={76} />
          <h1>Your money, behind your fingerprint.</h1>
          <p>
            {to
              ? 'Someone wants you to send them money. Make a Swipe account first: it takes a moment.'
              : 'Make a Swipe account, add money any way you like, pay any Swipe shop, and take it out whenever you want.'}
          </p>
          <button type="button" className="btn btn-primary btn-tall" onClick={make} disabled={busy}>
            {busy ? 'Making your account…' : 'Make my account'}
          </button>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      ) : (
        <>
          <CoinBurst paid={landed} from=".wallet .rcard" />
          <h1 className="vh">Your money</h1>
          <RechargeCard
            issuer="Your account"
            amount={balance ?? '0'}
            asset="USDC"
            invoiceId={null}
            labelledBy="wallet-balance"
            denom={<Odometer value={dollars(balance ?? '0')} />}
          >
            <p className="wallet-use">
              Scan a Swipe shop’s code with your camera and swipe to pay.
            </p>
          </RechargeCard>
          <section className="wallet-add" aria-label={DO[tab]}>
            <fieldset className="seg wallet-tabs">
              <legend className="vh">What to do</legend>
              {(Object.keys(DO) as Tab[]).map((t) => (
                <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
                  {t === 'add' ? 'Add' : t === 'out' ? 'Withdraw' : 'Receive'}
                </button>
              ))}
            </fieldset>
            <h2>{DO[tab]}</h2>
            {!account ? null : tab === 'add' ? (
              <AddMoney account={account} onAdded={look} />
            ) : tab === 'out' ? (
              <Withdraw
                account={account}
                balance={balance}
                open={() => connectAccount(account)}
                to={to}
                onSent={look}
                onShort={() => setTab('add')}
              />
            ) : (
              <ReceiveMoney account={account} />
            )}
          </section>
        </>
      )}
    </main>
  )
}
