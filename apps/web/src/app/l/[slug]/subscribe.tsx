'use client'

import { Icon, Odometer } from '@swipe/ui'
import Link from 'next/link'
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { AddMoney } from '@/components/add-money'
import { PayPage } from '@/components/pay-sheet'
import { ShareReceipt } from '@/components/receipt'
import { SwipeToPay } from '@/components/swipe'
import { api, type MySubscription, type PublicLink, SwipeApiError } from '@/lib/api'
import { dayOf, dollars, each, isTestnet, sign } from '@/lib/format'
import { inWords } from '@/lib/in-words'
import {
  addSpendKey,
  connectAccount,
  connectSaved,
  createWallet,
  findSpendKey,
  removeSpendKey,
  savedWallet,
} from '@/lib/wallet'

interface Asked {
  id: string
  public_key: string
  token: string
  rules: {
    limit_units: string
    period_ledgers: number
    max_payment_units: string
    approval_over_units: string
    payees: string[]
  }
}

const CENT = 100_000n
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** How many dollars the account lacks for `price`, as "9.00"; null when it has enough. */
async function shortBy(account: string, price: string): Promise<string | null> {
  const b = await api<{ units: string }>(`/v1/accounts/${account}/balance`)
  const missing = BigInt(Math.round(Number(price) * 1e7)) - BigInt(b.units)
  if (missing <= 0n) return null
  const cents = (missing + CENT - 1n) / CENT
  // The smallest top-up is a dollar.
  return (Number(cents < 100n ? 100n : cents) / 100).toFixed(2)
}

/**
 * A link that is paid regularly. One swipe lets the customer's own account pay this business this
 * much, this often, and nothing else; the first payment goes at once. They stop it here too.
 */
export function Subscribe({
  slug,
  link,
  ticket,
  leave,
}: {
  slug: string
  link: PublicLink & { amount: string; every: NonNullable<PublicLink['every']> }
  ticket: boolean
  leave: ReactNode
}) {
  const id = useId()
  const [name, setName] = useState('')
  const [account, setAccount] = useState<string | null>(null)
  const [balance, setBalance] = useState<string | null>(null)
  /** What they already have here; null for nothing, undefined while it isn't known. */
  const [mine, setMine] = useState<MySubscription | null | undefined>(undefined)
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const [step, setStep] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [short, setShort] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [stopping, setStopping] = useState(false)
  /** The payment taken while they watched, for its receipt. */
  const [first, setFirst] = useState<string | null>(null)
  const running = useRef(false)

  const { business, every } = link
  const s = sign(link.asset)
  const price = `${s}${dollars(link.amount)}`

  const look = useCallback(
    async (of: string) => {
      const all = await api<{ data: MySubscription[] }>(`/v1/accounts/${of}/subscriptions`)
      return all.data.find((x) => x.slug === slug) ?? null
    },
    [slug],
  )
  useEffect(() => {
    const saved = savedWallet()?.contractId ?? null
    setAccount(saved)
    if (!saved) return setMine(null)
    look(saved).then(setMine, () => setMine(null))
  }, [look])

  // biome-ignore lint/correctness/useExhaustiveDependencies: these are the moments it changes
  useEffect(() => {
    if (!account) return
    let gone = false
    api<{ amount: string }>(`/v1/accounts/${account}/balance`).then(
      (b) => !gone && setBalance(b.amount),
      () => {},
    )
    return () => {
      gone = true
    }
  }, [account, short, mine?.paid_count])

  const ready = !link.ask_name || Boolean(name.trim())

  /** Wait for the chain to show the payment that was just sent. */
  async function settled(sub: MySubscription) {
    let now = sub
    for (let i = 0; i < 40 && now.status === 'active' && now.paid_count === sub.paid_count; i++) {
      if (now.checkout) setFirst(now.checkout)
      await wait(1500)
      now = await api<MySubscription>(`/v1/subscribe/${sub.id}`).catch(() => now)
    }
    return now
  }

  async function start() {
    if (running.current || !ready) return
    running.current = true
    setPhase('busy')
    setError(null)
    try {
      setStep('Opening your account…')
      let wallet = await connectSaved()
      if (!wallet) {
        setStep('Making your account…')
        wallet = await createWallet('Swipe account')
        setAccount(wallet.contractId)
        if (isTestnet)
          await api('/v1/faucet', { method: 'POST', json: { account: wallet.contractId } }).catch(
            () => {},
          )
      } else {
        const already = await look(wallet.contractId)
        if (already) {
          setMine(already)
          return setPhase('idle')
        }
      }
      if (link.asset === 'USDC') {
        const missing = await shortBy(wallet.contractId, link.amount)
        if (missing) {
          setShort(missing)
          return setPhase('idle')
        }
      }

      setStep('Getting it ready…')
      const asked = await api<Asked>(`/v1/l/${slug}/subscribe`, {
        method: 'POST',
        json: {
          account: wallet.contractId,
          ...(link.ask_name ? { name: name.trim() } : {}),
        },
      })
      setStep('Confirm it’s you…')
      // They may have agreed already, on a try that lost its connection just after.
      const agreed = await findSpendKey(asked.public_key)
      const rule =
        agreed ??
        (await addSpendKey({
          publicKey: asked.public_key,
          name: link.title,
          token: asked.token,
          rules: {
            limit: BigInt(asked.rules.limit_units),
            periodLedgers: asked.rules.period_ledgers,
            maxPayment: BigInt(asked.rules.max_payment_units),
            approvalOver: BigInt(asked.rules.approval_over_units),
            payees: asked.rules.payees,
          },
          validUntilLedger: null,
        }))
      setStep(`Paying ${price}…`)
      const begun = await settled(
        await api<MySubscription>(`/v1/subscribe/${asked.id}/start`, {
          method: 'POST',
          json: { rule_id: rule },
        }),
      )
      setPhase(begun.paid_count > 0 ? 'done' : 'idle')
      setMine(begun)
    } catch (err) {
      setPhase('idle')
      setError(
        /not supported|PublicKeyCredential/i.test(String((err as Error)?.message))
          ? 'This browser can’t open a Swipe account. Try your phone’s own browser.'
          : inWords(err),
      )
    } finally {
      running.current = false
    }
  }

  /** They added money after a payment failed: take it now. */
  async function retry() {
    if (!mine) return
    setShort(null)
    setStopping(false)
    setStep('Paying…')
    setPhase('busy')
    try {
      const sent = await api<MySubscription>(`/v1/subscribe/${mine.id}/retry`, {
        method: 'POST',
        json: {},
      })
      // Sent: it stays late until the money is seen to land.
      let now = sent
      for (let i = 0; i < 30 && now.status === 'past_due' && now.problem === null; i++) {
        await wait(1500)
        now = await api<MySubscription>(`/v1/subscribe/${mine.id}`).catch(() => now)
      }
      setMine(now)
    } catch (err) {
      setError(inWords(err))
    } finally {
      setPhase('idle')
    }
  }

  async function stop() {
    if (!mine || !account || stopping) return
    setStopping(true)
    setError(null)
    try {
      await connectAccount(account)
      if (mine.rule_id !== null) await removeSpendKey(mine.rule_id)
      let over: MySubscription | null = null
      // The chain's answer can trail the change by a moment.
      for (let i = 0; !over; i++)
        try {
          over = await api<MySubscription>(`/v1/subscribe/${mine.id}/ended`, {
            method: 'POST',
            json: {},
          })
        } catch (err) {
          if (i >= 5 || !(err instanceof SwipeApiError && err.code === 'still_agreed')) throw err
          await wait(2000)
        }
      setMine(over)
      setAsking(false)
    } catch (err) {
      setError(inWords(err))
    } finally {
      setStopping(false)
    }
  }

  const going = mine && (mine.status === 'active' || mine.status === 'past_due')
  const ended = mine?.status === 'ended'

  const addTo = account && short && (
    <section className="pay-short" aria-labelledby={`${id}-short`}>
      <h2 id={`${id}-short`}>You need ${dollars(short)} more</h2>
      <AddMoney
        account={account}
        suggest={short}
        onAdded={() => {
          if (going) void retry()
          else setShort(null)
        }}
      />
      <button type="button" className="pay-back" onClick={() => setShort(null)}>
        <Icon name="back" size={18} /> Back
      </button>
    </section>
  )

  return (
    <PayPage
      ticket={ticket}
      leave={phase === 'busy' ? null : leave}
      verb={going ? 'You pay ' : link.active && !ended ? 'Pay ' : ''}
      business={business.name}
      amount={going ? mine.amount : link.amount}
      asset={link.asset}
      note={`${link.title}, every ${every}`}
      paid={phase === 'done'}
      closed={ended || (!link.active && !going)}
      after={first && phase === 'done' ? <ShareReceipt id={first} to={business.name} /> : null}
    >
      {mine === undefined ? (
        <div className="list-loading" role="status" aria-label="Loading" />
      ) : ended ? (
        <div className="plink" role="status">
          <h2 className="sub-said">It’s stopped</h2>
          <p className="plink-note">
            {business.name} can’t take anything more from your account for this.
          </p>
        </div>
      ) : going ? (
        <div className="plink">
          {addTo || (
            <>
              <div role="status">
                <h2 className="sub-said">
                  {mine.status === 'past_due'
                    ? 'The last payment didn’t go through'
                    : phase === 'done'
                      ? 'You’re in'
                      : 'You’re subscribed'}
                </h2>
                <p className="plink-note">
                  {mine.status === 'past_due'
                    ? 'Make sure there’s enough money in your account, and it is taken as soon as it can be.'
                    : `${sign(mine.asset)}${dollars(mine.amount)} ${each(mine.every)}, paid from your Swipe account.${
                        mine.next_payment_at ? ` Next on ${dayOf(mine.next_payment_at)}.` : ''
                      }`}
                </p>
              </div>
              {mine.status === 'past_due' ? (
                <button
                  type="button"
                  className="btn btn-primary btn-block"
                  disabled={phase === 'busy'}
                  onClick={async () => {
                    const missing =
                      account && mine.asset === 'USDC'
                        ? await shortBy(account, mine.amount).catch(() => null)
                        : null
                    if (missing) setShort(missing)
                    else void retry()
                  }}
                >
                  {phase === 'busy' ? step : `Pay ${sign(mine.asset)}${dollars(mine.amount)} now`}
                </button>
              ) : null}
              {asking ? (
                <div className="sub-stop">
                  <p>
                    <strong>Stop paying {business.name}?</strong> Your account won’t let them take
                    anything more.
                  </p>
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      onClick={stop}
                      disabled={stopping}
                    >
                      {stopping ? 'Stopping…' : 'Stop it'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => setAsking(false)}
                      disabled={stopping}
                    >
                      Keep it
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-quiet btn-block"
                  onClick={() => setAsking(true)}
                  disabled={phase === 'busy'}
                >
                  Stop this
                </button>
              )}
            </>
          )}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : !link.active ? (
        <p className="pay-closed">
          {business.name} isn’t taking payments here any more. Ask them for a new link.
        </p>
      ) : (
        addTo || (
          <div className="plink">
            {link.note ? <p className="plink-note">{link.note}</p> : null}
            {link.ask_name ? (
              <div className="field">
                <label htmlFor={`${id}-n`}>Your name</label>
                <input
                  id={`${id}-n`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="So they know who paid"
                  maxLength={60}
                  autoComplete="name"
                  enterKeyHint="done"
                  disabled={phase === 'busy'}
                />
              </div>
            ) : null}
            {account && link.asset === 'USDC' ? (
              <Link
                className="pay-balance"
                href="/wallet"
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
            <p className="pay-lead">
              {price} now, then {price} every {every}. You can stop it here whenever you like.
            </p>
            <SwipeToPay
              label={`Swipe to pay ${price}`}
              hint="Keep going"
              busyLabel={step}
              doneLabel="Paid"
              phase={phase}
              onCommit={start}
              disabled={!ready}
            />
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        )
      )}
    </PayPage>
  )
}
