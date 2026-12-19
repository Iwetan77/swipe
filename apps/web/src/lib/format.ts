import { network } from '@swipe/chain/browser'

/** "2.5" -> "2.50"; keeps every digit the API sends beyond cents (amounts are exact). */
export function dollars(amount: string): string {
  const [whole = '0', frac = ''] = amount.split('.')
  const cents = frac.replace(/0+$/, '').padEnd(2, '0')
  return `${Number(whole).toLocaleString('en-US')}.${cents}`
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
