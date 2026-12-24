'use client'

import { useId, useMemo, useState } from 'react'
import type { Coin } from '@/lib/api'
import { CoinLogo } from './coin-logo'
import { Check } from './icons'
import './add-money.css'

const SHOWN = 8

/** Every coin, the most used first, found by its name or its network's. */
export function CoinPicker({
  coins,
  coin,
  onPick,
}: {
  coins: Coin[]
  coin: Coin | null
  onPick: (coin: Coin) => void
}) {
  const id = useId()
  const [search, setSearch] = useState('')
  const found = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return coins.slice(0, SHOWN)
    return coins
      .filter((c) => words.every((w) => `${c.symbol} ${c.chain}`.toLowerCase().includes(w)))
      .slice(0, 24)
  }, [coins, search])

  return (
    <div className="addm-coins">
      <label className="vh" htmlFor={id}>
        Find a coin or a network
      </label>
      <input
        id={id}
        type="search"
        className="addm-search"
        placeholder={`Search ${coins.length || ''} coins, like “USDT Tron”`}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        autoComplete="off"
      />
      {found.length ? (
        <ul>
          {found.map((c) => (
            <li key={c.id}>
              <button type="button" aria-pressed={coin?.id === c.id} onClick={() => onPick(c)}>
                <CoinLogo logo={c.logo} network={c.network} symbol={c.symbol} />
                <span className="addm-coin-name">
                  <strong>{c.symbol}</strong>
                  <small>{c.chain}</small>
                </span>
                {coin?.id === c.id ? <Check size={18} /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No coin by that name. Try its short name, like BTC.</p>
      )}
    </div>
  )
}
