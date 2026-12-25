import { OffRampError } from '../offramp/provider.js'
import { type Coin, coinAmount, type TopupProvider } from './provider.js'

/*
 * NEAR Intents, through its 1Click API: https://1click.chaindefuser.com. Its coin list is public and
 * is also where practice gets its prices. It has no test network.
 */

const API = 'https://1click.chaindefuser.com/v0'

const CHAINS: Record<string, string> = {
  btc: 'Bitcoin',
  eth: 'Ethereum',
  sol: 'Solana',
  tron: 'Tron',
  bsc: 'BNB Chain',
  base: 'Base',
  arb: 'Arbitrum',
  pol: 'Polygon',
  avax: 'Avalanche',
  op: 'Optimism',
  ton: 'TON',
  sui: 'Sui',
  aptos: 'Aptos',
  xrp: 'XRP Ledger',
  doge: 'Dogecoin',
  ltc: 'Litecoin',
  bch: 'Bitcoin Cash',
  cardano: 'Cardano',
  zec: 'Zcash',
  dash: 'Dash',
  near: 'NEAR',
  starknet: 'Starknet',
  bera: 'Berachain',
  gnosis: 'Gnosis',
  scroll: 'Scroll',
  monad: 'Monad',
}

/** What most people hold, first and in this order; the rest follow by name. */
const FIRST = [
  'btc BTC',
  'eth ETH',
  'sol SOL',
  'tron USDT',
  'bsc BNB',
  'bsc USDT',
  'eth USDT',
  'sol USDC',
  'base USDC',
  'eth USDC',
  'base ETH',
  'ton USDT',
  'sui SUI',
  'xrp XRP',
  'doge DOGE',
  'ltc LTC',
  'tron TRX',
  'cardano ADA',
]

interface ListedToken {
  assetId: string
  symbol: string
  blockchain: string
  decimals: number
  price?: number | string
  coingeckoId?: string
}

const STELLAR_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'
type Raw = ListedToken & { contractAddress?: string }

/** The coin list as people read it: known chains, a price, no retired coins. */
export function readCoins(raw: ListedToken[]): Coin[] {
  const rank = (t: ListedToken) => {
    const i = FIRST.indexOf(`${t.blockchain} ${t.symbol}`)
    return i < 0 ? FIRST.length : i
  }
  return raw
    .filter(
      (t) => CHAINS[t.blockchain] && Number(t.price) > 0 && /^[A-Za-z0-9.]{1,12}$/.test(t.symbol),
    )
    .sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol))
    .map((t) => ({
      id: t.assetId,
      symbol: t.symbol,
      chain: CHAINS[t.blockchain] as string,
      network: t.blockchain,
      logo: t.coingeckoId ?? null,
      decimals: t.decimals,
      price: Number(t.price),
    }))
}

export interface NearConfig {
  apiKey: string
  refundAccount: string
  /** Swipe's Stellar account, where the USDC lands. It needs a USDC trustline. */
  recipient: string
}

export function nearClient(apiKey = '', fetcher: typeof fetch = fetch) {
  let held: { at: number; raw: Raw[] } | null = null
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetcher(`${API}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(apiKey ? { 'X-API-Key': apiKey } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      throw new OffRampError(502, 'Top-ups are not answering right now. Try again shortly.')
    }
    const json = (await res.json().catch(() => ({}))) as { message?: string }
    if (res.ok) return json as T
    // The one refusal a person can act on; the rest are the service's own words for its own faults.
    const least = /minimum swap amount is \$?([\d.]+)/i.exec(json.message ?? '')?.[1]
    if (least) throw new OffRampError(422, `This coin needs at least $${least} right now.`)
    if (/amount is too low/i.test(json.message ?? ''))
      throw new OffRampError(422, 'That is too little for this coin. Try a larger amount.')
    console.warn(`topup: 1Click ${res.status} ${path.split('?')[0]}: ${json.message ?? ''}`)
    throw new OffRampError(502, 'This coin can’t be used right now. Try another one.')
  }
  async function tokens(): Promise<Raw[]> {
    if (held && Date.now() - held.at < 60_000) return held.raw
    try {
      held = { at: Date.now(), raw: await call<Raw[]>('/tokens') }
    } catch (err) {
      if (!held) throw err
    }
    return (held as { raw: Raw[] }).raw
  }
  return { call, tokens }
}

export function nearTopups(
  cfg: NearConfig,
  opts: { fetcher?: typeof fetch; now?: () => number } = {},
): TopupProvider {
  const { call, tokens } = nearClient(cfg.apiKey, opts.fetcher)
  const now = opts.now ?? Date.now
  const refused = () => new OffRampError(502, 'This coin can’t be used right now. Try another one.')

  /** A one-time address for this coin that pays USDC to Swipe's Stellar account. */
  async function quote(
    coin: Coin,
    until: number,
    swap: { swapType: 'FLEX_INPUT' | 'EXACT_OUTPUT'; amount: string },
  ) {
    const usdc = (await tokens()).find(
      (t) =>
        t.blockchain === 'stellar' &&
        t.symbol === 'USDC' &&
        t.contractAddress === STELLAR_USDC_ISSUER,
    )
    if (!usdc) throw new OffRampError(502, 'This is not available right now.')
    const { quote: q } = await call<{
      quote: {
        depositAddress?: string
        depositMemo?: string
        amountIn?: string
        amountOut: string
        timeEstimate?: number
      }
    }>('/quote', {
      dry: false,
      ...swap,
      slippageTolerance: 100,
      originAsset: coin.id,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: usdc.assetId,
      recipient: cfg.recipient,
      recipientType: 'DESTINATION_CHAIN',
      // The person may have sent from an exchange, which can't take a refund.
      refundTo: cfg.refundAccount,
      refundType: 'INTENTS',
      deadline: new Date(until).toISOString(),
    })
    if (!q?.depositAddress || !/^\d+$/.test(q.amountOut) || q.amountOut === '0') throw refused()
    return {
      address: q.depositAddress,
      memo: q.depositMemo ?? null,
      send: /^[1-9]\d*$/.test(q.amountIn ?? '')
        ? fromUnits(q.amountIn as string, coin.decimals)
        : null,
      units: BigInt(q.amountOut),
      seconds: q.timeEstimate ?? 120,
    }
  }

  return {
    name: 'near',
    live: true,
    coins: async () => readCoins(await tokens()),

    async open({ coin, usd }) {
      const send = coinAmount(usd, coin.price, coin.decimals)
      const expiresAt = now() + 60 * 60_000
      const q = await quote(coin, expiresAt, {
        // Takes what is sent, give or take a little: people round, and exchanges take a fee.
        swapType: 'FLEX_INPUT',
        amount: toUnits(send, coin.decimals),
      })
      return { ...q, send, expiresAt }
    },

    async openExact({ coin, units, until }) {
      const q = await quote(coin, until, {
        // The dollars are fixed. What to send has a little room in it for the price to move, and
        // the service gives back what it didn't need.
        swapType: 'EXACT_OUTPUT',
        amount: units.toString(),
      })
      if (!q.send || q.units < units) throw refused()
      return { ...q, send: q.send, expiresAt: until }
    },

    async state({ address, memo }) {
      const query = new URLSearchParams({ depositAddress: address })
      if (memo) query.set('depositMemo', memo)
      const s = await call<{ status: string; swapDetails?: { amountOut?: string } }>(
        `/status?${query}`,
      )
      switch (s.status) {
        case 'SUCCESS': {
          const out = s.swapDetails?.amountOut
          // Finished but without saying how much: ask again rather than guess with money.
          return out && /^[1-9]\d*$/.test(out)
            ? { state: 'arrived', units: BigInt(out) }
            : { state: 'arriving' }
        }
        case 'REFUNDED':
        case 'FAILED':
          return { state: 'refunded' }
        case 'KNOWN_DEPOSIT_TX':
        case 'PROCESSING':
          return { state: 'arriving' }
        default:
          return { state: 'waiting' }
      }
    },
  }
}

/** "0.05" as whole units of a coin with this many decimals. */
export function toUnits(amount: string, decimals: number): string {
  const [w = '0', f = ''] = amount.split('.')
  return BigInt(`${w}${f.slice(0, decimals).padEnd(decimals, '0')}`).toString()
}

/** Whole units of a coin with this many decimals as "0.05". */
export function fromUnits(units: string, decimals: number): string {
  if (!decimals) return units
  const s = units.padStart(decimals + 1, '0')
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`.replace(/\.?0+$/, '')
}
