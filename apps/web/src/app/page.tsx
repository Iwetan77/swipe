import { Icon } from '@swipe/ui'
import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import Link from 'next/link'
import { Foil, PaidStamp, RechargeCard } from '@/components/card'
import { Coin } from '@/components/coin'
import { Fingerprint, Wallet } from '@/components/icons'
import { CodeTabs } from '@/components/landing/code-tabs'
import { Headline, Reveals } from '@/components/landing/reveals'
import { StartSwipe } from '@/components/landing/start-swipe'
import { TryKey } from '@/components/landing/try-key'
import { TrySwipe } from '@/components/landing/try-swipe'
import { Qr } from '@/components/qr'
import { SwipeMark } from '@/components/swipe-mark'
import { proof } from '@/lib/proof'
import { chosenNetwork, PUBLIC_API_URL, sessionCookieName } from '@/lib/server'
import './home.css'

/** Links into the code go to the part they talk about, never to the front of the repository. */
const CODE = 'https://github.com/Iwetan77/swipe'
const SITE = 'https://justswipe.vercel.app'
const EXPLORER = 'https://stellar.expert/explorer/testnet'

export const metadata: Metadata = {
  title: { absolute: 'Swipe · Just swipe it' },
  description:
    'A dollar account for small businesses, on Stellar. Take payments on your phone, give out keys with limits, and pay everyone at once. Swipe pays the network fees.',
}

/** Real testnet transactions, by their name in DEPLOYMENTS.json. */
const PROOF = [
  ['webCheckoutPay', 'A customer swipes to pay', 'Fingerprint account, no fee to pay', 'Paid'],
  ['acceptPlainTransfer', 'A Stellar wallet pays', 'Sent straight to the invoice', 'Paid'],
  ['controlOverLimit', 'A staff key tries $0.40', '$0.65 of its $1.00 day is spent', 'Refused'],
  ['controlFreeze', 'The owner freezes the key', 'Signed with a passkey', 'Frozen'],
  ['controlFrozen', 'The frozen key tries again', 'Key is frozen', 'Refused'],
  ['webPayoutBatch', 'Two people, one payout', 'One line paid, one refused', 'Sent'],
  ['agentMcpPay', 'An AI agent buys a report', '$0.05, inside its limit', 'Paid'],
] as const

const CONTRACTS = [
  ['invoiceRegistry', 'Invoice registry', 'Each invoice can be paid once'],
  ['spendPolicy', 'Spend policy', 'Holds every key to its limits'],
  ['payoutBatch', 'Payout batch', 'Pays a list, line by line'],
] as const

const PAYOUT = [
  ['Tunde', 'Deliveries', '40.00', true],
  ['Amina', 'Weekend counter', '35.00', true],
  ['Kola Foods', 'Flour and sugar', '120.00', true],
  ['New helper', 'Saturday', '10.00', false],
] as const

const KEYPAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'] as const

/** A phone, drawn as a sticker, showing one of Swipe's own screens. */
function Phone({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="phone" role="img" aria-label={label}>
      <div className="phone-screen on-card" aria-hidden="true" inert>
        <div className="phone-top">
          <SwipeMark />
          <span>Charge</span>
        </div>
        {children}
      </div>
    </div>
  )
}

function Question({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <details className="qa" data-reveal="rise">
      <summary>
        {q}
        <Icon name="plus" size={22} />
      </summary>
      <p>{children}</p>
    </details>
  )
}

export default async function Home() {
  const signedIn = (await cookies()).has(sessionCookieName(await chosenNetwork()))
  const go = signedIn ? '/dashboard' : '/start'
  const goLabel = signedIn ? 'Open your business' : 'Set up your business'

  return (
    <div className="home">
      <Reveals />
      <a className="home-skip" href="#main">
        Skip to the page
      </a>
      <header className="home-head">
        <div className="home-wrap">
          <Link href="/" aria-label="Swipe home">
            <SwipeMark />
          </Link>
          <nav aria-label="On this page">
            <a href="#charge">Get paid</a>
            <a href="#keys">Keys</a>
            <a href="#payouts">Pay out</a>
            <a href="#developers">Developers</a>
          </nav>
          <Link className="btn btn-paper btn-small home-money" href="/wallet">
            Your money
          </Link>
          <Link className="btn btn-primary btn-small" href={go}>
            {signedIn ? 'Open Swipe' : 'Set up'}
          </Link>
        </div>
      </header>

      <main id="main">
        <section className="hero">
          <svg
            className="hero-swoosh"
            viewBox="0 0 1440 420"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <path pathLength={1} d="M-40 330C240 400 560 400 820 300S1240 70 1500 150" />
            <path pathLength={1} d="M-40 330C240 400 560 400 820 300S1240 70 1500 150" />
          </svg>
          <div className="home-wrap hero-in">
            <div className="hero-copy">
              <h1>
                Just <em>swipe</em> it.
              </h1>
              <p>
                A dollar account for small businesses. Type the amount, your customer swipes, and
                the ticket turns to Paid. No card machine, and $0.00 in network fees.
              </p>
              <div className="hero-actions">
                <Link className="btn btn-primary btn-tall" href={go}>
                  {goLabel}
                </Link>
                <a className="btn btn-paper btn-tall" href="#charge">
                  See how it works
                </a>
              </div>
              <p className="hero-status">Your customer installs nothing.</p>
            </div>
            <TrySwipe />
          </div>
        </section>

        <section className="counter on-card" id="charge">
          <div className="home-wrap">
            <div className="sec-head">
              <Headline>Your phone is the whole counter.</Headline>
              <p data-reveal="rise">
                Paid shows only when Stellar confirms the money, matched to that one ticket. A
                screenshot can’t fool it.
              </p>
            </div>
            <ol className="phones">
              <li data-reveal="phone">
                <h3>Type the amount</h3>
                <Phone label="Swipe’s Charge screen: $12.50 typed on the keypad">
                  <RechargeCard
                    issuer="Ada's Bakery"
                    amount="12.50"
                    asset="USDC"
                    invoiceId={null}
                    note="Two meat pies"
                  />
                  <div className="keypad">
                    {KEYPAD.map((k) => (
                      <span className="key" key={k}>
                        {k === 'del' ? <Icon name="del" size={26} /> : k}
                      </span>
                    ))}
                  </div>
                  <span className="btn btn-paper btn-block btn-tall">
                    <Icon name="tap" size={22} /> Charge $12.50
                  </span>
                </Phone>
              </li>
              <li data-reveal="phone">
                <h3>Show the code</h3>
                <Phone label="The $12.50 ticket, waiting for payment, with a QR code">
                  <RechargeCard
                    issuer="Ada's Bakery"
                    amount="12.50"
                    asset="USDC"
                    invoiceId="482915"
                    note="Two meat pies"
                  >
                    <Foil scraped={false} label="Waiting for payment">
                      {null}
                    </Foil>
                    <Qr value={SITE} label="" size={200} />
                    <p className="charge-hint">Show this to your customer, or send the link.</p>
                  </RechargeCard>
                </Phone>
              </li>
              <li data-reveal="phone">
                <h3>Watch it turn to Paid</h3>
                <Phone label="The same ticket, stamped Paid">
                  <RechargeCard
                    issuer="Ada's Bakery"
                    amount="12.50"
                    asset="USDC"
                    invoiceId="482915"
                    note="Two meat pies"
                  >
                    <Foil scraped label="">
                      <PaidStamp>With Swipe at 12:04</PaidStamp>
                    </Foil>
                  </RechargeCard>
                  <p className="phone-said">
                    <strong>Paid.</strong> $12.50 for Two meat pies is in your account.
                  </p>
                  <span className="btn btn-paper btn-block">
                    <Icon name="tap" size={20} /> Next charge
                  </span>
                </Phone>
              </li>
            </ol>
          </div>
        </section>

        <section className="payers">
          <div className="home-wrap">
            <Headline>Dollars or naira. Nothing to install.</Headline>
            <div className="payers-grid">
              <article className="payer payer-new" data-reveal="stick">
                <Fingerprint className="payer-print" strokeWidth={1.1} />
                <h3>New to all this</h3>
                <p>
                  They open the link and use their fingerprint or face. That makes an account on the
                  spot, with nothing to install and nothing to write down. Then they swipe.
                </p>
              </article>
              <article className="payer payer-wallet" data-reveal="stick">
                <div className="payer-slip">
                  <span className="payer-icon">
                    <Wallet size={26} />
                  </span>
                  <span>
                    Send exactly <b>$12.50</b> to
                    <span className="mono">WAHB DZHA … IBFU M</span>
                  </span>
                </div>
                <h3>Already holds USDC</h3>
                <p>
                  Every ticket has its own address. They send the exact amount from any Stellar
                  wallet, and it lands on the right sale.
                </p>
              </article>
              <article className="payer payer-naira" data-reveal="stick">
                <p className="payer-sum">
                  <span>Send exactly</span>
                  ₦19,475
                  <span>to a one-time bank account</span>
                </p>
                <div>
                  <h3>Has naira, not dollars</h3>
                  <p>They pick Naira and send it from their own bank app. You still get dollars.</p>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="keys-band" id="keys">
          <div className="home-wrap keys-in">
            <div className="sec-copy">
              <Headline>Give out a key, not your account.</Headline>
              <p data-reveal="rise">
                Staff, a card or an AI agent each spend with their own key. You set what it can
                spend; a contract on Stellar holds it to that, even if the key leaks.
              </p>
              <p data-reveal="rise">
                Try to overspend with this one. Anything above its threshold comes to you, and you
                approve that one payment.
              </p>
              <a
                className="textlink"
                href={`${EXPLORER}/tx/${proof.transactions.controlOverLimit}`}
                target="_blank"
                rel="noreferrer"
              >
                See a real refusal on Stellar <Icon name="external" size={16} />
              </a>
            </div>
            <div data-reveal="stick">
              <TryKey />
            </div>
          </div>
        </section>

        <section className="payouts" id="payouts">
          <div className="home-wrap payouts-in">
            <div className="sheets" data-reveal="papers">
              <div className="csv mono" aria-hidden="true">
                name,amount
                <br />
                Tunde,40.00
                <br />
                Amina,35.00
                <br />
                Kola Foods,120.00
                <br />
                New helper,10.00
              </div>
              <div className="sheet">
                <div className="sheet-top">
                  <h3>Friday pay</h3>
                  <span className="sheet-state">Partly paid</span>
                </div>
                <ul>
                  {PAYOUT.map(([who, what, amount, ok]) => (
                    <li key={who} data-ok={ok}>
                      <span>
                        <strong>{who}</strong>
                        <small>{what}</small>
                      </span>
                      <b>${amount}</b>
                      <span className="sheet-chip">{ok ? 'Paid' : 'Not paid'}</span>
                    </li>
                  ))}
                </ul>
                <p className="sheet-total">
                  <span>Paid out</span>
                  <b>$195.00</b>
                </p>
              </div>
            </div>
            <div className="sec-copy">
              <Headline>Pay everyone with one swipe.</Headline>
              <p data-reveal="rise">
                Drop in a CSV of names and amounts, check it, and approve once. Each line is paid or
                refused on its own, and a refused line’s money stays with you.
              </p>
              <dl className="more">
                <div>
                  <dt>Invoices</dt>
                  <dd>
                    Bill a customer line by line. They can send a 24-hour link so someone else pays
                    it.
                  </dd>
                </div>
                <div>
                  <dt>Naira cash-out</dt>
                  <dd>A preview for now: the rate is an example and no money moves.</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="devs on-card" id="developers">
          <div className="home-wrap devs-in">
            <div className="sec-head">
              <Headline>Built for code and AI agents too.</Headline>
              <p data-reveal="rise">
                An API with a TypeScript SDK, signed webhooks, a command line and an MCP server.
                Agents pay per request with x402 or MPP, inside the key you gave them.
              </p>
              <a
                className="textlink"
                href={`${CODE}/tree/main/packages/sdk`}
                target="_blank"
                rel="noreferrer"
              >
                Start with the SDK <Icon name="external" size={16} />
              </a>
            </div>
            <div data-reveal="code">
              <CodeTabs api={PUBLIC_API_URL} />
            </div>
          </div>
        </section>

        <section className="proof" id="proof">
          <div className="home-wrap proof-in">
            <div className="sec-copy">
              <Headline>Check the receipts yourself.</Headline>
              <p data-reveal="rise">
                These are Swipe’s own runs on Stellar. Open any line to see the transaction,
                refusals included.
              </p>
              <ul className="contracts">
                {CONTRACTS.map(([id, name, what]) => (
                  <li key={id} data-reveal="rise">
                    <a
                      href={`${EXPLORER}/contract/${proof.contracts[id]}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <strong>{name}</strong>
                      <small>{what}</small>
                      <Icon name="external" size={18} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="printer">
              <div className="printer-slot" aria-hidden="true" />
              <div className="printer-paper">
                <ol>
                  {PROOF.map(([id, what, how, state]) => (
                    <li key={id}>
                      <a
                        href={`${EXPLORER}/tx/${proof.transactions[id]}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <span>
                          <strong>{what}</strong>
                          <small>{how}</small>
                        </span>
                        <span className="proof-end">
                          <span className="proof-state" data-state={state}>
                            {state}
                          </span>
                          <span className="mono">{proof.transactions[id].slice(0, 8)}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        </section>

        <section className="faq" id="faq">
          <div className="home-wrap faq-in">
            <Headline>Questions people ask</Headline>
            <div>
              <Question q="Has it been audited?">
                Not yet. The account software it builds on, and Swipe’s own contracts, haven’t had
                an independent security audit, so keep amounts small.
              </Question>
              <Question q="Does my customer need crypto?">
                No. They can pick Naira and send a bank transfer. To pay in dollars they need USDC,
                but no app, no seed phrase and no coins for fees. A first-time payer makes an
                account with a fingerprint or face.
              </Question>
              <Question q="What if my customer’s account is empty?">
                They add money on the spot: any of the usual coins, like Bitcoin, Solana or USDT, a
                naira bank transfer, or USDC from a Stellar wallet. It arrives as dollars, and they
                carry on paying.
              </Question>
              <Question q="How do I take money out?">
                Send it to any Stellar wallet that holds USDC, or to another Swipe account by its
                link or code. It arrives in seconds. Cashing out to a Nigerian bank is a preview for
                now.
              </Question>
              <Question q="What does it cost?">
                Nothing. Swipe pays every network fee, for you and for whoever pays you.
              </Question>
              <Question q="Can Swipe move my money?">
                No. Swipe can issue and close invoices for your account, and nothing else. Moving
                money takes your passkey, or a key you gave out, inside its limits.
              </Question>
              <Question q="Can I be paid from another network?">
                That part is built but not proven end to end yet: USDC sent with Circle’s CCTP from
                Base, Ethereum, Arc or Solana is picked up and brought into your account.
              </Question>
            </div>
          </div>
        </section>

        <section className="close">
          <Coin className="close-coin close-coin-a" size={150} />
          <Coin className="close-coin close-coin-b" size={92} />
          <Coin className="close-coin close-coin-c" size={116} />
          <div className="home-wrap close-in" data-reveal="drop">
            <Headline>Take your first payment today.</Headline>
            <p data-reveal="rise">
              Name your business and use your fingerprint. It takes about a minute.
            </p>
            <StartSwipe href={go} label={signedIn ? 'Swipe to open' : 'Swipe to set up'} />
          </div>
        </section>
      </main>

      <footer className="home-foot on-card">
        <div className="home-wrap">
          <nav className="foot-cols" aria-label="Footer">
            <div data-reveal="rise">
              <h3>Run a shop</h3>
              <Link href="/start">Open your shop</Link>
              <Link href="/charge">Take a payment</Link>
              <Link href="/dashboard">See today’s takings</Link>
              <Link href="/wallet">Your own money</Link>
            </div>
            <div data-reveal="rise">
              <h3>Build with it</h3>
              <a href={`${CODE}/tree/main/packages/sdk`}>TypeScript SDK</a>
              <a href={`${CODE}/tree/main/packages/cli`}>Command line</a>
              <a href={`${CODE}/tree/main/packages/mcp`}>MCP server for agents</a>
            </div>
            <div data-reveal="rise">
              <h3>Know how it works</h3>
              <a href="#proof">Real receipts</a>
              <a href={`${CODE}/blob/main/docs/CONTRACTS.md`}>The contracts, in plain words</a>
              <a href={`${CODE}/blob/main/docs/KEYS.md`}>What a key can and can’t do</a>
            </div>
          </nav>
          <div className="foot-mark" data-reveal="swoosh">
            <SwipeMark />
          </div>
        </div>
      </footer>
    </div>
  )
}
