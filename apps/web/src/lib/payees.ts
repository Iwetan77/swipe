import { toBaseUnits } from '@swipe/sdk/money'

/** Someone on a payout: what the owner typed, before anything is checked. */
export interface Payee {
  id: string
  name: string
  to: string
  amount: string
}

export const MAX_PAYEES = 60

const ADDRESS = /^[GC][A-Z2-7]{55}$/i
/** Long enough to be a try at an address, even one with a letter missing. */
const NEARLY = /^[GC][A-Z0-9]{24,}$/i
const NUMBER = /^[$€]?\s?[\d,]*\.?\d+$/

export const isAddress = (to: string) => ADDRESS.test(to)

/** An address on its own, or the one inside a link from someone's Receive screen. */
export const addressIn = (typed: string) => /[?&]to=([A-Z0-9]+)/i.exec(typed)?.[1] ?? typed.trim()

export const blank = (): Payee => ({ id: crypto.randomUUID(), name: '', to: '', amount: '' })
export const isBlank = (p: Payee) => !(p.name.trim() || p.to.trim() || p.amount.trim())

/** What to pay in base units, or null when it isn't an amount above zero. */
export function amountOf(p: Payee): bigint | null {
  try {
    const units = toBaseUnits(p.amount)
    return units > 0n ? units : null
  } catch {
    return null
  }
}

/** One line of a sheet as cells. Copied cells come apart at tabs, files at ; or commas. */
function cellsOf(line: string): string[] {
  const between = ['\t', ';', ','].find((d) => line.includes(d))
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"' && quoted && line[i + 1] === '"') {
      cell += ch
      i++
    } else if (ch === '"') quoted = !quoted
    else if (ch === between && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else cell += ch
  }
  return [...cells, cell.trim()]
}

/**
 * A pasted or uploaded list as people. The columns can be in any order: an address looks like
 * one, a heading row names the amount if there is one, and whatever is left is the name.
 */
export function readList(text: string): Payee[] {
  const rows = text.split(/\r?\n/).filter((l) => l.trim())
  let amountAt = -1
  const first = cellsOf(rows[0] ?? '')
  if (!first.some((c) => NUMBER.test(c) || NEARLY.test(addressIn(c)))) {
    amountAt = first.findIndex((c) => /amount|pay|salary|wage|total/i.test(c))
    rows.shift()
  }
  return rows.map((row) => {
    const cells = cellsOf(row)
    const toAt = cells.findIndex((c) => NEARLY.test(addressIn(c)))
    const payAt = amountAt >= 0 ? amountAt : cells.findIndex((c, i) => i !== toAt && NUMBER.test(c))
    // "1,200.00" without quotes comes apart at its comma. Leave it for the owner to fill in.
    const cut = !row.includes('\t') && /^\d{3}(\.\d+)?$/.test(cells[payAt + 1] ?? '')
    return {
      ...blank(),
      to: addressIn(cells[toAt] ?? ''),
      amount: cut ? '' : (cells[payAt] ?? '').replace(/[^\d.]/g, ''),
      name: cells
        .filter((c, i) => c && i !== toAt && i !== payAt && !(cut && i === payAt + 1))
        .join(', ')
        .slice(0, 80),
    }
  })
}
