/*
 * Topping up a Swipe account with any crypto. The person picks a coin and an amount in dollars and
 * gets a one-time address. What arrives there is turned into USDC in Swipe's own Stellar account,
 * and Swipe passes on exactly what arrived, once.
 *
 * It goes through Swipe's account because the swap service pays out to classic Stellar accounts
 * only, and a Swipe account is a contract.
 */

export interface Coin {
  /** The service's id for this coin on this chain. */
  id: string
  symbol: string
  /** The chain in plain words, "Bitcoin" or "Solana". */
  chain: string
  decimals: number
  /** The chain's short code, for its logo. */
  network: string
  /** The coin's CoinGecko id, for its logo; null if it has none. */
  logo: string | null
  /** Dollars for one coin. */
  price: number
}

export interface TopupAddress {
  address: string
  /** Some chains need this alongside the address, or the money is lost. */
  memo: string | null
  /** How much of the coin to send, as a decimal string. */
  send: string
  /** USDC base units expected to land. */
  units: bigint
  expiresAt: number
  /** How long it usually takes, in seconds. */
  seconds: number
}

export type TopupState =
  | { state: 'waiting' | 'arriving' }
  /** The USDC is in Swipe's account: this many base units. */
  | { state: 'arrived'; units: bigint }
  /** It could not be swapped. */
  | { state: 'refunded' }

export interface TopupProvider {
  readonly name: 'near' | 'practice'
  /** false: no coins move. */
  readonly live: boolean
  coins(): Promise<Coin[]>
  open(input: { coin: Coin; usd: number }): Promise<TopupAddress>
  /**
   * An address that turns the coin into exactly `units` of USDC, for paying a charge. What is sent
   * after `until`, or is too little, never becomes dollars.
   */
  openExact(input: { coin: Coin; units: bigint; until: number }): Promise<TopupAddress>
  state(ref: { address: string; memo: string | null; units: bigint }): Promise<TopupState>
}

/** A dollar amount as a coin amount, rounded up at `places` digits: never less than asked for. */
export function coinAmount(usd: number, price: number, decimals: number): string {
  // Six significant digits is finer than any price here, and short enough to type.
  const places = Math.min(decimals, Math.max(2, 6 - Math.ceil(Math.log10(usd / price))))
  const unit = 10 ** places
  return (Math.ceil((usd / price) * unit - 1e-9) / unit).toFixed(places).replace(/\.?0+$/, '')
}
