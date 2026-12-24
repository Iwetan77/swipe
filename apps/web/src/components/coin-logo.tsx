import { COIN_LOGOS, NETWORK_LOGOS } from '@/lib/logos'
import './coin-logo.css'

/** Coins whose own logo already is their network's: a badge would only repeat it. */
const SAME: Record<string, string> = {
  bitcoin: 'btc',
  ethereum: 'eth',
  solana: 'sol',
  tron: 'tron',
  sui: 'sui',
  aptos: 'aptos',
  ripple: 'xrp',
  dogecoin: 'doge',
  litecoin: 'ltc',
  'bitcoin-cash': 'bch',
  zcash: 'zec',
  dash: 'dash',
  cardano: 'cardano',
  near: 'near',
  starknet: 'starknet',
  'berachain-bera': 'bera',
}

/**
 * A coin's real logo, with the network it's on in the corner: USDC on Solana and USDC on Base look
 * alike otherwise, and sending on the wrong one loses the money. Always beside the coin's name, so
 * it says nothing to a screen reader.
 */
export function CoinLogo({
  logo,
  network,
  symbol,
  size = 38,
}: {
  /** The coin's CoinGecko id, if it has one. */
  logo: string | null | undefined
  network?: string | null
  symbol: string
  size?: number
}) {
  const known = logo && COIN_LOGOS.has(logo)
  const badge = network && NETWORK_LOGOS.has(network) && !(logo && SAME[logo] === network)
  return (
    <span className="coinl" style={{ '--coinl': `${size}px` } as React.CSSProperties} aria-hidden>
      {known ? (
        // biome-ignore lint/performance/noImgElement: a tiny local SVG, nothing to optimise
        <img src={`/logos/coins/${logo}.svg`} alt="" width={size} height={size} loading="lazy" />
      ) : (
        <span className="coinl-letter">{symbol.charAt(0).toUpperCase()}</span>
      )}
      {badge ? (
        // biome-ignore lint/performance/noImgElement: a tiny local SVG, nothing to optimise
        <img
          className="coinl-net"
          src={`/logos/networks/${network}.svg`}
          alt=""
          width={18}
          height={18}
          loading="lazy"
        />
      ) : null}
    </span>
  )
}
