'use client'

import { Icon } from '@swipe/ui'
import { useEffect, useRef, useState } from 'react'
import { Foil, PaidStamp, RechargeCard } from '@/components/card'
import { Coin } from '@/components/coin'
import { SwipeToPay } from '@/components/swipe'

/** Where each coin lands when the ticket is paid: x and y in px, turn in degrees, size in px. */
const COINS = [
  [-236, -190, -30, 68],
  [-150, -296, 18, 46],
  [-20, -318, -12, 58],
  [120, -292, 26, 42],
  [250, -150, -20, 64],
  [252, 60, 14, 40],
  [-246, 40, -8, 44],
] as const

/** The ticket on the landing page is the real checkout's swipe, with nothing behind it. */
export function TrySwipe() {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const paid = phase === 'done'

  function pay() {
    setPhase('busy')
    timer.current = setTimeout(() => setPhase('done'), 700)
  }

  return (
    <div className="try" data-paid={paid || undefined}>
      <div className="try-coins" aria-hidden="true">
        {COINS.map(([x, y, turn, size], i) => (
          <span
            key={`${x}:${y}`}
            style={
              {
                '--x': `${x}px`,
                '--y': `${y}px`,
                '--turn': `${turn}deg`,
                '--wait': `${380 + i * 35}ms`,
              } as React.CSSProperties
            }
          >
            <Coin size={size} />
          </span>
        ))}
      </div>
      <RechargeCard
        issuer="Ada's Bakery"
        amount="12.50"
        asset="USDC"
        invoiceId="482915"
        note="Two meat pies"
      >
        <Foil scraped={paid} label="Waiting for payment">
          <PaidStamp>With Swipe, fee $0.00</PaidStamp>
        </Foil>
        <SwipeToPay
          label="Swipe to pay"
          busyLabel="Paying…"
          doneLabel="Paid"
          phase={phase}
          onCommit={pay}
        />
        <div className="try-note">
          <p>{paid ? 'Nothing was charged.' : 'A practice ticket. Nothing is charged.'}</p>
          {paid ? (
            <button type="button" className="try-again" onClick={() => setPhase('idle')}>
              <Icon name="refresh" size={16} /> Swipe again
            </button>
          ) : null}
        </div>
      </RechargeCard>
    </div>
  )
}
