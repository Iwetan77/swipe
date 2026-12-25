import { network } from '@swipe/chain/browser'

/** "2.5" -> "2.50"; keeps every digit the API sends beyond cents (amounts are exact). */
export function dollars(amount: string): string {
  const [whole = '0', frac = ''] = amount.split('.')
  const cents = frac.replace(/0+$/, '').padEnd(2, '0')
  return `${Number(whole).toLocaleString('en-US')}.${cents}`
}

/** "142857.1" -> "142,857.1": commas to read by, every digit kept. */
export function grouped(amount: string): string {
  const [whole = '0', frac] = amount.split('.')
  const w = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  return frac === undefined ? w : `${w}.${frac}`
}

/** A readable serial for a registry invoice id: groups of four digits. */
export function serial(invoiceId: string): string {
  return invoiceId
    .padStart(12, '0')
    .slice(-12)
    .replace(/(\d{4})(?=\d)/g, '$1 ')
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`

export const txUrl = (hash: string) => `${network.explorer}/tx/${hash}`
export const accountUrl = (a: string) => `${network.explorer}/contract/${a}`

export const isTestnet = network.name === 'testnet'

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/** Base units (7 decimals on Stellar) to a dollar string: 12500000 -> "1.25". */
export function units(u: string | bigint): string {
  const n = BigInt(u)
  const whole = n / 10_000_000n
  const frac = (n % 10_000_000n).toString().padStart(7, '0')
  return dollars(`${whole}.${frac}`)
}

/** "3 min ago", "2 h ago", "yesterday": for a line of context, never for a record. */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

export const hourName = (h: number) =>
  h === 0 ? 'midnight' : h < 12 ? `${h}am` : h === 12 ? 'noon' : `${h - 12}pm`

export function dayAndTime(iso: string): string {
  return `${new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(iso)}`
}

export const statusText = {
  paid: 'Paid',
  requires_payment: 'Waiting',
  expired: 'Expired',
  canceled: 'Cancelled',
} as const

/** The sign an amount is written with. */
export const sign = (asset: string) => (asset === 'EURC' ? '€' : '$')

/**
 * What someone typed in an amount box, as a plain decimal. Many phones have only a comma on the
 * number keypad, so "12,50" is 12.50 and never 1250. "1,250" and "1.200,50", pasted whole, are
 * read as they are written.
 */
export function typedAmount(raw: string): string {
  const text = raw.replace(/[^\d.,]/g, '')
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','))
  if (last < 0) return text
  const mark = text[last] as string
  const parts = text.split(mark)
  const mixed = text.includes('.') && text.includes(',')
  const thousands = parts.slice(1).every((p) => p.length === 3) && /^\d{1,3}$/.test(parts[0] ?? '')
  // Only a comma followed by three digits groups thousands by itself: "1.250" is one and a quarter.
  if (!mixed && thousands && (mark === ',' || parts.length > 2)) return parts.join('')
  const at = mixed ? last : text.indexOf(mark)
  const digits = (part: string) => part.replace(/\D/g, '')
  return `${digits(text.slice(0, at))}.${digits(text.slice(at + 1).split(mark)[0] ?? '')}`
}

/** "a month", as in "$20 a month". */
export const each = (every: 'day' | 'week' | 'month') => `a ${every}`

/** "25 January". */
export const dayOf = (iso: string | number) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
