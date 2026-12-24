'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { AddMoney } from '@/components/add-money'
import { RechargeCard } from '@/components/card'
import { CoinBurst } from '@/components/coin-burst'
import { Fingerprint } from '@/components/icons'
import { SwipeMark } from '@/components/swipe-mark'
import { api, SwipeApiError } from '@/lib/api'
import { createWallet, savedWallet } from '@/lib/wallet'
import './wallet.css'

/** A person's own Swipe account on this device: what is in it, and how to put more in. */
export function WalletPage() {
  const [account, setAccount] = useState<string | null | undefined>(undefined)
  const [balance, setBalance] = useState<string | null>(null)
  const [landed, setLanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setAccount(savedWallet()?.contractId ?? null), [])

  const look = useCallback(async () => {
    if (!account) return
    const b = await api<{ amount: string }>(`/v1/accounts/${account}/balance`).catch(() => null)
    if (b) setBalance(b.amount)
  }, [account])
  useEffect(() => {
    void look()
    const t = setInterval(look, 5000)
    return () => clearInterval(t)
  }, [look])

  const added = useCallback(() => {
    setLanded(true)
    // Ready for the next one: the burst goes off when this turns true.
    setTimeout(() => setLanded(false), 3000)
    void look()
  }, [look])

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
          <p>Make a Swipe account, add money any way you like, and pay any Swipe shop from it.</p>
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
            issuer="Your Swipe account"
            amount={balance ?? '0'}
            asset="USDC"
            invoiceId={null}
            labelledBy="wallet-balance"
          >
            <p className="wallet-use">
              Scan a Swipe shop’s code with your camera and swipe to pay.
            </p>
          </RechargeCard>
          <section className="wallet-add" aria-labelledby="add-h">
            <h2 id="add-h">Add money</h2>
            {account ? <AddMoney account={account} onAdded={added} /> : null}
          </section>
        </>
      )}
    </main>
  )
}
