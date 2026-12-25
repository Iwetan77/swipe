/**
 * Money is integer base units, always. A Stellar asset such as USDC has 7 decimals, so
 * "12.5" dollars is 125_000_000n base units. Nothing in Swipe does arithmetic on floats.
 */

/** Decimals of a classic Stellar asset (and its Stellar Asset Contract). */
export const STELLAR_DECIMALS = 7

const DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/

/** "12.50" → 125000000n. Rejects negatives, exponents and more decimals than the asset has. */
export function toBaseUnits(amount: string, decimals = STELLAR_DECIMALS): bigint {
  const text = amount.trim()
  if (!DECIMAL.test(text)) throw new RangeError(`not a plain decimal amount: "${amount}"`)
  const [whole = '0', frac = ''] = text.split('.')
  if (frac.length > decimals)
    throw new RangeError(`"${amount}" has more than ${decimals} decimal places`)
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
}

const WRITTEN = /^[$€]?\s?(\d+|\d{1,3}(?:,\d{3})+)(\.\d+)?$/

/**
 * An amount as people write it in a sheet, as a plain decimal: "$1,200.50" → "1200.50". Null when
 * it could mean two things: "12,50" and "1.200,00" are never guessed at.
 */
export function readAmount(written: string): string | null {
  const m = WRITTEN.exec(written.trim())
  if (!m?.[1]) return null
  return m[1].replaceAll(',', '').replace(/^0+(?=\d)/, '') + (m[2] ?? '')
}

/** 125000000n → "12.5". The shortest exact decimal; no rounding ever happens. */
export function fromBaseUnits(units: bigint, decimals = STELLAR_DECIMALS): string {
  const negative = units < 0n
  const abs = negative ? -units : units
  const base = 10n ** BigInt(decimals)
  const whole = abs / base
  const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '')
  return `${negative ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`
}

/** 125000000n → "$12.50". Display only: cents are shown, sub-cent dust is shown in full. */
export function formatDollars(units: bigint, decimals = STELLAR_DECIMALS, symbol = '$'): string {
  const exact = fromBaseUnits(units < 0n ? -units : units, decimals)
  const [whole = '0', frac = ''] = exact.split('.')
  const cents = frac.length <= 2 ? frac.padEnd(2, '0') : frac
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${units < 0n ? '-' : ''}${symbol}${grouped}.${cents}`
}
