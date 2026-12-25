'use client'

import { useId } from 'react'
import { dollars, typedAmount } from '@/lib/format'
import './send-money.css'

/** "10", "9.5" and "9.50" are amounts; "" and "9.123" are not. */
export const goodAmount = (amount: string) =>
  /^\d{1,7}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0

/** Whether an account holding `balance` can't cover `amount`. */
export const isShort = (amount: string, balance: string | null) =>
  balance !== null && goodAmount(amount) && Number(amount) > Number(balance)

/** How many dollars to take out of an account, with all of it one press away. */
export function AmountField({
  amount,
  onAmount,
  balance,
  busy,
  onShort,
  symbol = '$',
  short = `You have $${dollars(balance ?? '0')}.`,
}: {
  amount: string
  onAmount: (amount: string) => void
  /** What the account holds, as "12.5"; null while it loads. */
  balance: string | null
  busy: boolean
  /** Takes the person to where they can add money. */
  onShort?: () => void
  symbol?: string
  /** Said when `amount` is more than `balance`. */
  short?: string
}) {
  const id = useId()
  return (
    <div className="sendm-amount">
      <div className="sendm-amount-top">
        <label htmlFor={id}>How much?</label>
        {balance !== null && Number(balance) >= 0.01 ? (
          <button
            type="button"
            onClick={() => onAmount((Math.floor(Number(balance) * 100) / 100).toFixed(2))}
            disabled={busy}
          >
            All of it
          </button>
        ) : null}
      </div>
      <div className="sendm-amount-box">
        <span aria-hidden="true">{symbol}</span>
        <input
          id={id}
          inputMode="decimal"
          value={amount}
          onChange={(e) => onAmount(typedAmount(e.target.value))}
          placeholder="0"
          autoComplete="off"
          disabled={busy}
        />
      </div>
      {isShort(amount, balance) ? (
        <p className="sendm-short">
          {short}
          {onShort ? (
            <button type="button" onClick={onShort}>
              Add money
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}
