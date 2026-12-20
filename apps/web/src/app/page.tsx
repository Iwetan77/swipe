import Link from 'next/link'
import { PaidStamp, RechargeCard } from '@/components/card'
import { Coin } from '@/components/coin'
import { SwipeMark } from '@/components/swipe-mark'
import { isTestnet } from '@/lib/format'
import './home.css'

export default function Home() {
  return (
    <div className="home">
      <header className="home-head">
        <SwipeMark />
        {isTestnet ? <span className="net">Testnet</span> : null}
      </header>
      <main className="home-main">
        <section className="home-copy">
          <h1>
            Just <em>swipe</em> it.
          </h1>
          <p>
            Take dollars at your counter from any phone. Type the amount, show the card, and watch
            it turn to Paid the moment the network confirms. Nobody needs crypto, a card machine or
            gas money.
          </p>
          <div className="home-actions">
            <Link className="btn btn-primary" href="/start">
              Set up your business
            </Link>
            <Link className="btn btn-quiet" href="/dashboard">
              See payments
            </Link>
          </div>
        </section>
        <div className="home-card" aria-hidden="true">
          <Coin className="home-coin home-coin-a" size={88} />
          <Coin className="home-coin home-coin-b" size={56} />
          <RechargeCard
            issuer="Ada's Bakery"
            amount="12.50"
            asset="USDC"
            invoiceId="482915"
            note="Two meat pies"
          >
            <div className="foil-wrap foil-texture home-foil">
              <div className="foil-under">
                <PaidStamp>With Swipe at 12:04</PaidStamp>
              </div>
              <div className="foil foil-texture">
                <span className="foil-label">Waiting for payment</span>
              </div>
            </div>
          </RechargeCard>
          <p className="home-sample">Sample card</p>
        </div>
      </main>
    </div>
  )
}
