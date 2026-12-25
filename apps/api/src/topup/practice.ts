import { randomBytes } from 'node:crypto'
import { nearClient, readCoins } from './near.js'
import { type Coin, coinAmount, type TopupProvider } from './provider.js'

/** Real coins and prices to choose from, should the list be out of reach. */
const FALLBACK: Coin[] = [
  {
    id: 'btc',
    symbol: 'BTC',
    chain: 'Bitcoin',
    network: 'btc',
    logo: 'bitcoin',
    decimals: 8,
    price: 48_000,
  },
  {
    id: 'eth',
    symbol: 'ETH',
    chain: 'Ethereum',
    network: 'eth',
    logo: 'ethereum',
    decimals: 18,
    price: 2_000,
  },
  {
    id: 'sol',
    symbol: 'SOL',
    chain: 'Solana',
    network: 'sol',
    logo: 'solana',
    decimals: 9,
    price: 60,
  },
  {
    id: 'tron-usdt',
    symbol: 'USDT',
    chain: 'Tron',
    network: 'tron',
    logo: 'tether',
    decimals: 6,
    price: 1,
  },
]

/**
 * Where the swap service has no network: the same steps at today's real prices, with nothing to
 * send. The address can't be mistaken for a real one, so no wallet will ever send coins to it.
 */
export function practiceTopups(now: () => number, fetcher: typeof fetch = fetch): TopupProvider {
  const { tokens } = nearClient('', fetcher)
  const address = (coin: Coin) =>
    `PRACTICE-${coin.symbol.toUpperCase()}-${randomBytes(5).toString('hex').toUpperCase()}`
  return {
    name: 'practice',
    live: false,
    coins: () => tokens().then(readCoins, () => FALLBACK),
    open: async ({ coin, usd }) => ({
      address: address(coin),
      memo: null,
      send: coinAmount(usd, coin.price, coin.decimals),
      units: BigInt(Math.round(usd * 100)) * 100_000n,
      expiresAt: now() + 60 * 60_000,
      seconds: 40,
    }),
    openExact: async ({ coin, units, until }) => ({
      address: address(coin),
      memo: null,
      send: coinAmount(Number(units) / 1e7, coin.price, coin.decimals),
      units,
      expiresAt: until,
      seconds: 40,
    }),
    state: async () => ({ state: 'waiting' }),
  }
}
