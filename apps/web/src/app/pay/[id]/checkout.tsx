'use client'

import { assets } from '@swipe/chain/browser'
import { Icon, Odometer } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AddMoney } from '@/components/add-money'
import { Foil, PaidStamp } from '@/components/card'
import { CopyValue } from '@/components/copy'
import { Check, External, Wallet as WalletIcon } from '@/components/icons'
import { PayLoading, PayNotice, PayPage } from '@/components/pay-sheet'
import { Qr } from '@/components/qr'
import { SwipeToPay } from '@/components/swipe'
import {
  api,
  type CheckoutView,
  type CryptoPayment,
  type NairaPayment,
  SwipeApiError,
} from '@/lib/api'
import { NotChecked } from '@/lib/focus'
import { dollars, grouped, isTestnet, shortAddress, sign, txUrl } from '@/lib/format'
import { type HostApp, hostApp, tellHost } from '@/lib/host-app'
import { startedCrypto, startedNaira } from '@/lib/started'
import { untilLoaded } from '@/lib/until-loaded'
import { connectSaved, createWallet, savedWallet, signPayment, type Wallet } from '@/lib/wallet'
import { AskSomeone, InvoiceDetails } from './invoice-parts'
import { cryptoSent, PayCrypto } from './pay-crypto'
import { nairaSent, PayNaira } from './pay-naira'
import '../pay.css'

type Phase = 'idle' | 'busy' | 'done'
type Way = 'dollars' | 'naira' | 'crypto'
const WAYS: Record<Way, string> = { dollars: 'Dollars', naira: 'Naira', crypto: 'Crypto' }

/** Who sent a someone-else-pays link, shown above the payment it opens. */
export type AskedBy = { name: string; note: string | null }

export function Checkout({
  id,
  askedBy,
  first = null,
  overApp = false,
}: {
  id: string
  askedBy?: AskedBy
  /** The payment as the server read it, so the page arrives already dressed. */
  first?: CheckoutView | null
  /** Opened over someone's own site by swipe.js. */
  overApp?: boolean
}) {
  const [view, setView] = useState(first)
  const [missing, setMissing] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [hasWallet, setHasWallet] = useState<string | null>(null)
  const [way, setWay] = useState<Way>('dollars')
  const [naira, setNaira] = useState<NairaPayment | null>(null)
  const [crypto, setCrypto] = useState<CryptoPayment | null>(null)
  /** Dollars in the account this phone pays from, as "12.5"; null until known. */
  const [balance, setBalance] = useState<string | null>(null)
  const [toppedUp, setToppedUp] = useState(false)
  /** Adding money: to which account, how much to suggest, and whether they are short of it. */
  const [adding, setAdding] = useState<{ account: string; by: string; short: boolean } | null>(null)
  const [opening, setOpening] = useState(false)
  const watching = useRef(false)
  /** The app this checkout was opened from, when it's in a window of its own. */
  const [host, setHost] = useState<HostApp | null>(null)
  /** It was still to be paid when this page opened, so it's this customer who just paid it. */
  const paidHere = useRef(false)

  const load = useCallback(async () => {
    try {
      const v = await api<CheckoutView>(`/v1/checkout/${id}`)
      setView(v)
      return v
    } catch (err) {
      if (err instanceof SwipeApiError && err.status === 404) setMissing(true)
      return null
    }
  }, [id])

  useEffect(() => {
    void load()
    setHasWallet(savedWallet()?.contractId ?? null)
  }, [load])

  // Keep looking while the card is open: a wallet payment can land at any moment, even one sent
  // just before the time ran out. And one dropped request must not leave the page loading forever.
  const status = missing ? 'missing' : (view?.status ?? 'loading')
  useEffect(() => {
    if (!['loading', 'requires_payment', 'expired'].includes(status)) return
    const t = setInterval(load, phase === 'busy' ? 1500 : status === 'expired' ? 10_000 : 4000)
    return () => clearInterval(t)
  }, [status, phase, load])

  useEffect(() => {
    if (view?.status === 'paid') setPhase('done')
  }, [view?.status])

  useEffect(() => setHost(hostApp()), [])

  // They left to send their coins and came back: carry on from there.
  useEffect(() => {
    const started = startedCrypto.get(id)
    if (!started) return
    const forget = () => startedCrypto.set(id, null)
    return untilLoaded(
      () => api<CryptoPayment>(`/v1/crypto/${started}`),
      (p) => {
        if (p.status === 'expired') return forget()
        setCrypto(p)
        setWay('crypto')
      },
      forget,
    )
  }, [id])

  // The same for naira, which they send from their bank's app.
  useEffect(() => {
    const started = startedNaira.get(id)
    if (!started) return
    const forget = () => startedNaira.set(id, null)
    return untilLoaded(
      () => api<NairaPayment>(`/v1/naira/${started}`),
      (n) => {
        if (n.status === 'expired' || n.status === 'failed') return forget()
        setNaira(n)
        setWay('naira')
      },
      forget,
    )
  }, [id])

  useEffect(() => {
    if (view?.status === 'requires_payment') paidHere.current = true
    if (view && !askedBy) tellHost(view)
  }, [view, askedBy])

  // Paid: once the coins have landed, back to where they came from.
  const goTo = askedBy ? null : (view?.success_url ?? null)
  useEffect(() => {
    if (view?.status !== 'paid' || !paidHere.current || askedBy || !(host || goTo)) return
    const t = setTimeout(() => {
      if (host) window.close()
      else if (goTo) window.location.assign(goTo)
    }, 3200)
    return () => clearTimeout(t)
  }, [view?.status, host, goTo, askedBy])

  // What the account holds: before paying, after adding money, and what is left once it's paid.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these are the moments it changes
  useEffect(() => {
    if (!hasWallet) return
    let gone = false
    api<{ amount: string }>(`/v1/accounts/${hasWallet}/balance`).then(
      (b) => !gone && setBalance(b.amount),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [hasWallet, toppedUp, adding, view?.status])

  async function pay() {
    if (!view || watching.current) return
    watching.current = true
    setError(null)
    setPhase('busy')
    let paying: string | null = null
    try {
      let fresh = false
      setStep('Opening your account…')
      // If it is there but won't open, say so. A new account would leave the old one's money behind.
      let wallet: Wallet | null = await connectSaved()
      if (!wallet) {
        setStep('Making your account…')
        wallet = await createWallet('Swipe account')
        fresh = true
        setHasWallet(wallet.contractId)
      }
      paying = wallet.contractId
      if (fresh && isTestnet) await testDollars(wallet)

      setStep('Preparing the payment…')
      let prepared: { func: string; auth: string[]; latest_ledger: number }
      try {
        prepared = await prepare(wallet)
      } catch (err) {
        if (!(isTestnet && !fresh && /enough dollars/i.test(String((err as Error).message))))
          throw err
        await testDollars(wallet)
        prepared = await prepare(wallet)
      }

      setStep('Confirm it’s you…')
      const auth = await signPayment(wallet, prepared.auth, prepared.latest_ledger)

      setStep('Sending…')
      await api(`/v1/checkout/${id}/submit`, {
        method: 'POST',
        json: { func: prepared.func, auth },
      })
      setStep('Almost there…')
      // The watcher marks it paid from the chain; the poll above picks that up.
    } catch (err) {
      setPhase('idle')
      const said = message(err)
      const by = paying && /enough dollars/i.test(said) ? await shortBy(paying) : null
      if (paying && by) setAdding({ account: paying, by, short: true })
      else setError(said)
      void load()
    } finally {
      watching.current = false
    }
  }

  /** Add money before paying. Someone new gets their account first: the money needs a place to land. */
  async function addMoney() {
    if (!view || watching.current) return
    watching.current = true
    setError(null)
    setOpening(true)
    try {
      let account = hasWallet
      if (!account) {
        account = (await createWallet('Swipe account')).contractId
        setHasWallet(account)
      }
      setAdding({ account, by: (await shortBy(account)) ?? '10', short: false })
    } catch (err) {
      setError(message(err))
    } finally {
      watching.current = false
      setOpening(false)
    }
  }

  /** How many dollars the account lacks for this payment, as "9.00"; null if it can't be told. */
  async function shortBy(account: string): Promise<string | null> {
    const b = await api<{ units: string }>(`/v1/accounts/${account}/balance`).catch(() => null)
    if (!b || !view) return null
    const CENT = 100_000n
    const missing = BigInt(view.amount_units) - BigInt(b.units)
    if (missing <= 0n) return null
    const cents = (missing + CENT - 1n) / CENT
    // The smallest top-up is a dollar.
    return (Number(cents < 100n ? 100n : cents) / 100).toFixed(2)
  }

  async function prepare(wallet: Wallet) {
    return api<{ func: string; auth: string[]; latest_ledger: number }>(
      `/v1/checkout/${id}/prepare`,
      { method: 'POST', json: { payer: wallet.contractId } },
    )
  }

  async function testDollars(wallet: Wallet) {
    setStep('Adding $5 to your account…')
    try {
      await api('/v1/faucet', { method: 'POST', json: { account: wallet.contractId } })
      // Known before it's spent, so that what is left afterwards is seen to go down.
      const b = await api<{ amount: string }>(`/v1/accounts/${wallet.contractId}/balance`).catch(
        () => null,
      )
      if (b) setBalance(b.amount)
    } catch (err) {
      if (err instanceof SwipeApiError && err.code === 'already_funded')
        throw new Error('This account doesn’t have enough dollars left. Pay another way instead.')
      throw err
    }
  }

  // A server from before `from_app` still sends what an app asked for.
  const fromApp = view?.from_app ?? Boolean(view?.appearance || view?.cancel_url)
  const ticket = !(overApp || host || fromApp)

  if (missing)
    return (
      <PayNotice ticket={ticket} title="This charge isn’t available">
        The link may be incomplete. Ask the business to show the code again.
      </PayNotice>
    )

  if (!view) return <PayLoading ticket={ticket} />

  const amount = dollars(view.amount)
  const paid = view.status === 'paid'
  /** Money is on its way, so nobody else should pay and there is no other way to. */
  const sent = nairaSent(naira) || cryptoSent(crypto)
  // Their naira or coins can arrive after the charge closes. They still need to see what became of it.
  const closed = !sent && (view.status === 'expired' || view.status === 'canceled')
  const ways: Way[] = [
    'dollars',
    ...(view.naira ? (['naira'] as const) : []),
    ...(view.crypto ? (['crypto'] as const) : []),
  ]
  const issuer = assets[view.asset.toLowerCase() as 'usdc' | 'eurc']?.split(':')[1] ?? ''

  const leave =
    askedBy || paid ? null : host ? (
      <button type="button" className="pay-leave" onClick={() => window.close()}>
        <Icon name="close" size={18} /> Cancel
      </button>
    ) : view.cancel_url ? (
      <a className="pay-leave" href={view.cancel_url}>
        <Icon name="back" size={18} /> Go back
      </a>
    ) : null

  return (
    <PayPage
      ticket={ticket}
      look={view.appearance}
      // Mid-payment there is nowhere else to be.
      leave={phase === 'busy' ? null : leave}
      verb={paid ? 'Paid to ' : closed ? '' : 'Pay '}
      business={view.business.name}
      amount={view.amount}
      asset={view.asset}
      note={view.description}
      invoiceId={view.invoice_id}
      paid={paid}
      closed={closed}
      before={
        askedBy && !paid ? (
          <aside className="pay-asked" aria-label="Who asked">
            <span className="pay-asked-who">{askedBy.name} asked you to pay this</span>
            {askedBy.note ? <q>{askedBy.note}</q> : null}
          </aside>
        ) : null
      }
      after={
        <>
          {view.invoice ? <InvoiceDetails invoice={view.invoice} asset={view.asset} /> : null}
          {!paid && !closed && !askedBy && !host && !sent ? (
            <AskSomeone id={view.id} until={view.expires_at} />
          ) : null}
          {paid && host && !askedBy ? (
            <button type="button" className="btn btn-primary" onClick={() => window.close()}>
              Back to {view.business.name}
            </button>
          ) : paid && goTo ? (
            <a className="btn btn-primary" href={goTo}>
              Back to {view.business.name}
            </a>
          ) : null}
          {paid && hasWallet && !host && !goTo ? (
            <Link className="pay-balance pay-left" href="/wallet?do=withdraw">
              <span>
                {balance !== null ? 'Left in your account' : 'Your account'}
                <small>Move your money</small>
              </span>
              {balance !== null ? (
                <strong>
                  $<Odometer value={dollars(balance)} settled />
                </strong>
              ) : null}
              <Icon name="chevron" size={16} />
            </Link>
          ) : null}
          {paid && ticket ? (
            <p className="pay-said">
              {`${sign(view.asset)}${amount}`}
              {view.description ? ` for ${view.description}` : ''}. You can close this page.
            </p>
          ) : null}
        </>
      }
    >
      {paid ? (
        <Receipt view={view} ticket={ticket} />
      ) : closed ? (
        <p className="pay-closed">
          This charge has closed. Ask {view.business.name} to start a new one. If you already sent
          money for it, ask them to send it back.
        </p>
      ) : (
        <>
          {ways.length > 1 ? (
            <fieldset className="seg pay-way">
              <legend className="vh">Pay with</legend>
              {ways.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={way === w}
                  onClick={() => setWay(w)}
                  // Once it's paid for, or a swipe is going through, there is one way only.
                  disabled={way !== w && (phase === 'busy' || sent)}
                >
                  {WAYS[w]}
                </button>
              ))}
            </fieldset>
          ) : null}
          {/* Drawn before the amount is known: arriving late, it would push the swipe bar out
                from under the finger. */}
          {way === 'dollars' && hasWallet && view.asset === 'USDC' ? (
            <Link
              className="pay-balance"
              href="/wallet?do=withdraw"
              // Mid-payment there is nowhere else to be.
              onClick={(e) => phase === 'busy' && e.preventDefault()}
            >
              <span>
                Your balance
                <small>Move your money</small>
              </span>
              {balance !== null ? (
                <strong>
                  $<Odometer value={dollars(balance)} />
                </strong>
              ) : null}
              <Icon name="chevron" size={16} />
            </Link>
          ) : null}
          {adding && way === 'dollars' ? (
            <section className="pay-short" aria-labelledby="short-h">
              <h2 id="short-h">
                {adding.short ? `You need $${dollars(adding.by)} more` : 'Add money'}
              </h2>
              <AddMoney
                account={adding.account}
                suggest={adding.by}
                naira={!view.naira}
                onAdded={() => {
                  setAdding(null)
                  setToppedUp(true)
                }}
              />
              <button type="button" className="pay-back" onClick={() => setAdding(null)}>
                <Icon name="back" size={18} /> Back to paying
              </button>
            </section>
          ) : way === 'crypto' ? (
            <PayCrypto
              id={id}
              payee={view.business.name}
              amount={amount}
              crypto={crypto}
              onChange={setCrypto}
              onSettled={load}
            />
          ) : way === 'naira' ? (
            <PayNaira
              id={id}
              payee={view.business.name}
              naira={naira}
              onChange={setNaira}
              onSettled={load}
            />
          ) : (
            <>
              <p className="pay-lead">
                {toppedUp
                  ? 'Your money is in. Swipe to pay.'
                  : hasWallet
                    ? `Paying from your Swipe account ${shortAddress(hasWallet)}.`
                    : 'Your fingerprint or face makes a Swipe account. No app to install, no fees.'}
              </p>
              <SwipeToPay
                label={`Swipe to pay ${sign(view.asset)}${amount}`}
                busyLabel={step}
                doneLabel="Paid"
                phase={phase}
                onCommit={pay}
                disabled={opening}
              />
              {error ? (
                <p className="error" role="alert">
                  {error}
                </p>
              ) : null}
              {view.asset === 'USDC' ? (
                <button
                  type="button"
                  className="pay-row"
                  onClick={addMoney}
                  disabled={opening || phase === 'busy'}
                >
                  <Icon name="plus" size={20} />
                  <span>
                    {opening ? 'Opening your account…' : 'Add money'}
                    <small>
                      {view.crypto
                        ? 'Keep some in, and next time just swipe'
                        : 'With Bitcoin, Solana, USDT and more'}
                    </small>
                  </span>
                  <Icon name="chevron" size={16} />
                </button>
              ) : null}
              <details className="pay-wallet">
                <summary>
                  <WalletIcon size={20} />
                  Pay from a Stellar wallet instead
                </summary>
                <div className="pay-wallet-body">
                  <p>
                    Send exactly{' '}
                    <strong>
                      {grouped(view.amount)} {view.asset}
                    </strong>{' '}
                    to this address. The address carries the invoice number, so the payment finds
                    this card by itself.
                  </p>
                  <Qr value={view.pay_to} label="QR code of the payment address" size={184} />
                  <CopyValue label="Address" value={view.pay_to} />
                  <CopyValue
                    label="Amount"
                    value={view.amount}
                    display={`${grouped(view.amount)} ${view.asset}`}
                  />
                  <p className="hint">
                    {view.asset} issued by <span className="mono">{shortAddress(issuer)}</span>
                    {isTestnet ? ' on testnet' : ''}. Any other amount or asset is not accepted.
                  </p>
                </div>
              </details>
            </>
          )}
        </>
      )}
    </PayPage>
  )
}

/** Paid, when, and where to check it for themselves. */
function Receipt({ view, ticket }: { view: CheckoutView; ticket: boolean }) {
  // In the reader's own time zone, which only their browser knows.
  const [when, setWhen] = useState<string | null>(null)
  useEffect(() => {
    if (!view.paid_at) return
    const at = new Date(view.paid_at)
    setWhen(at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))
  }, [view.paid_at])
  const details = (
    <>
      {when}
      {view.paid_tx ? (
        <>
          {' · '}
          <a href={txUrl(view.paid_tx)} target="_blank" rel="noreferrer">
            Proof <External size={14} />
          </a>
        </>
      ) : null}
    </>
  )
  if (ticket)
    return (
      <Foil scraped label="">
        <PaidStamp>{details}</PaidStamp>
      </Foil>
    )
  return (
    <div className="pay-paid" role="status">
      <span className="pay-tick" aria-hidden="true">
        <Check size={34} />
      </span>
      <h2>Paid</h2>
      <p>{details}</p>
    </div>
  )
}

function message(err: unknown): string {
  if (err instanceof SwipeApiError || err instanceof NotChecked) return err.message
  const m = err instanceof Error ? err.message : String(err)
  if (/not supported|PublicKeyCredential/i.test(m))
    return 'This browser cannot make passkeys. Pay from a Stellar wallet instead.'
  // Libraries talk about addresses and indexers. A person gets words they can use.
  if (!m || m.length > 140 || /[CG][A-Z2-7]{55}|XDR|RPC/.test(m)) {
    console.warn(err)
    return 'Something went wrong on our side. Nothing was taken. Try again.'
  }
  return m
}
