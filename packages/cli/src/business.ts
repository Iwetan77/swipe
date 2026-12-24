/**
 * The business half of the CLI: charge, invoice, pay out and look around with the business's
 * API key (SWIPE_API_KEY), through the same SDK a shop's own server would use.
 *
 * Nothing here can move the business's money. A payout is only drafted: the owner opens the link
 * it prints and signs with their passkey.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  fromBaseUnits,
  type Invoice,
  type Key,
  type PaymentIntent,
  type Payout,
  type Swipe,
} from '@swipe/sdk'
import QRCode from 'qrcode'

/** Something the person typed that Swipe can't use. Printed without a stack trace. */
export class UsageError extends Error {}

export interface Io {
  /** The answer: stdout, so it can be piped. */
  out: (line: string) => void
  /** Progress and hints: stderr. */
  log: (line: string) => void
  txUrl: (hash: string) => string
  /** Whether `log` goes to a terminal that shows colour. */
  color?: boolean
}

export const BUSINESS_HELP = `  charge <amount>     Make a payment link and show its QR code.
        [--for <text>] [--asset USDC|EURC] [--wait] [--id <your order id>]
        --wait stays until the customer has paid. The same --id never charges twice.
  charges             The latest charges. [--status paid|requires_payment|expired|canceled]
  cancel <charge>     Close a charge so its link can't be paid.
  link <what for>     A payment link anyone can pay, as often as you like. [--amount <price>] (left
        out, they choose) [--note <text>] [--asset USDC|EURC] [--id <your id>]
  links               Payment links, and what each has brought in.
  invoice             Bill someone. --to <name> --due <YYYY-MM-DD> --line "Bread, 6, 0.50"
        [--line ...] [--email <address>] [--memo <text>] [--asset USDC|EURC] [--id <your id>]
  invoices            Invoices and where each one stands.
  payout <file.csv>   Draft a payout from address,amount,note rows. The owner signs it in the
        dashboard; until then no money moves. [--name <text>] [--asset USDC|EURC]
  payouts             Payouts, and how many lines were paid.
  keys                Who else can spend, and what each has left today.
  asks                Payments waiting for the owner's approval.
  today               What came in today.`

type Args = Record<string, string | boolean | string[] | undefined>

const asset = (v: unknown): 'USDC' | 'EURC' | undefined => {
  if (v === undefined) return undefined
  const a = String(v).toUpperCase()
  if (a === 'USDC' || a === 'EURC') return a
  throw new UsageError(`--asset takes USDC or EURC, not "${v}".`)
}

/** "4.5" -> "$4.50"; extra decimals are kept, since amounts are exact. */
export function money(amount: string, a: 'USDC' | 'EURC' = 'USDC'): string {
  const [whole = '0', frac = ''] = amount.split('.')
  return `${a === 'EURC' ? '€' : '$'}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}.${frac.padEnd(2, '0')}`
}

/** "Bread, sliced, 6, 0.50": the last two parts are quantity and price; the rest is the name. */
export function parseLine(text: string) {
  const parts = text.split(',').map((p) => p.trim())
  const unit_amount = parts.pop() ?? ''
  const quantity = Number(parts.pop())
  const description = parts.join(', ')
  if (
    !description ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    !/^\d+(\.\d+)?$/.test(unit_amount)
  )
    throw new UsageError(
      `A line reads "what, how many, price each", like "Bread, 6, 0.50". Got "${text}".`,
    )
  return { description, quantity, unit_amount }
}

/** A QR code in half-block characters, black on white even in a dark terminal, so it scans. */
async function qr(text: string, color: boolean) {
  const code = await QRCode.toString(text, { type: 'utf8', margin: 2 })
  if (!color) return code
  return code
    .split('\n')
    .map((l) => `\x1b[30;107m${l}\x1b[0m`)
    .join('\n')
}

/** Rows as aligned columns, two spaces apart. */
export function table(rows: string[][]): string[] {
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)))
  return rows.map((r) =>
    r
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd(),
  )
}

const STATUS: Record<PaymentIntent['status'], string> = {
  requires_payment: 'waiting',
  paid: 'paid',
  expired: 'expired',
  canceled: 'cancelled',
}

const when = (iso: string) => iso.slice(0, 16).replace('T', ' ')

const chargeRow = (p: PaymentIntent) => [
  p.id,
  money(p.amount, p.asset),
  STATUS[p.status],
  when(p.paid_at ?? p.created_at),
  p.description ?? '',
]

const invoiceRow = (i: Invoice) => [
  i.number,
  money(i.amount, i.asset),
  i.status === 'canceled' ? 'cancelled' : i.status,
  `due ${i.due_date}`,
  i.customer.name,
]

const payoutRow = (p: Payout) => [
  p.name ?? p.id,
  money(p.amount, p.asset),
  p.status === 'settled'
    ? `${p.paid_count} of ${p.line_count} paid`
    : p.status === 'draft'
      ? 'waiting for the owner'
      : 'sent',
  p.dashboard_url,
]

function keyRow(k: Key) {
  const state =
    k.status === 'pending'
      ? 'not added yet'
      : k.chain?.frozen
        ? 'frozen'
        : k.chain
          ? 'on'
          : 'unknown'
  const left = k.chain ? `${money(k.chain.left, k.asset)} left of` : 'limit'
  return [k.name, k.kind, state, `${left} ${money(k.rules.limit, k.asset)} a ${k.rules.period}`]
}

const OPTIONS: Record<string, NonNullable<Parameters<typeof parseArgs>[0]>['options']> = {
  charge: {
    for: { type: 'string' },
    asset: { type: 'string' },
    id: { type: 'string' },
    wait: { type: 'boolean' },
  },
  charges: { status: { type: 'string' } },
  cancel: {},
  invoice: {
    to: { type: 'string' },
    email: { type: 'string' },
    due: { type: 'string' },
    line: { type: 'string', multiple: true },
    memo: { type: 'string' },
    asset: { type: 'string' },
    id: { type: 'string' },
  },
  link: {
    amount: { type: 'string' },
    note: { type: 'string' },
    asset: { type: 'string' },
    id: { type: 'string' },
  },
  links: {},
  invoices: {},
  payout: { name: { type: 'string' }, asset: { type: 'string' } },
  payouts: {},
  keys: {},
  asks: {},
  today: {},
}

export const isBusinessCommand = (cmd: string) => Object.hasOwn(OPTIONS, cmd)

/** Run one business command. Returns the exit code. */
export async function business(swipe: Swipe, cmd: string, argv: string[], io: Io): Promise<number> {
  let values: Args
  let first: string | undefined
  try {
    const p = parseArgs({
      args: argv,
      options: { ...OPTIONS[cmd], json: { type: 'boolean' } },
      allowPositionals: true,
    })
    values = p.values as Args
    first = p.positionals[0]
  } catch (err) {
    throw new UsageError((err as Error).message)
  }
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined)
  /** Print the API's own answer for scripts, or lines for people. */
  const show = (raw: unknown, lines: () => string[]) => {
    if (values.json) io.out(JSON.stringify(raw, null, 2))
    else for (const l of lines()) io.out(l)
  }
  const list = (raw: unknown, rows: string[][], none: string) =>
    show(raw, () => (rows.length ? table(rows) : [none]))

  switch (cmd) {
    case 'charge': {
      if (!first) throw new UsageError('How much? For example: swipe charge 4.50 --for "Coffee"')
      const amount = first.replace(/^[$€]/, '')
      const intent = await swipe.paymentIntents.create(
        { amount, asset: asset(values.asset), description: str('for') },
        { idempotencyKey: str('id') ?? randomUUID() },
      )
      if (!values.json) {
        io.log(await qr(intent.checkout_url, io.color ?? false))
        io.log(
          `${money(intent.amount, intent.asset)}. Any Stellar wallet can also pay the exact amount to`,
        )
        io.log(intent.pay_to)
      }
      if (!values.wait) {
        show(intent, () => [intent.checkout_url])
        return 0
      }
      if (!values.json) io.out(intent.checkout_url)
      io.log('Waiting for the customer…')
      const done = await swipe.paymentIntents.waitForPaid(intent.id, {
        timeoutMs: Math.max(0, Date.parse(intent.expires_at) - Date.now()) + 90_000,
      })
      show(done, () => [
        done.status === 'paid'
          ? `PAID ${money(done.amount, done.asset)}  ${done.paid_tx ? io.txUrl(done.paid_tx) : ''}`.trimEnd()
          : `Not paid: ${STATUS[done.status]}.`,
      ])
      return done.status === 'paid' ? 0 : 1
    }
    case 'charges': {
      const status = str('status')
      if (status && !(status in STATUS))
        throw new UsageError(`--status takes ${Object.keys(STATUS).join(', ')}.`)
      const r = await swipe.paymentIntents.list({
        ...(status ? { status: status as PaymentIntent['status'] } : {}),
        limit: 20,
      })
      list(r.data, r.data.map(chargeRow), 'No charges yet. Make one: swipe charge 4.50')
      return 0
    }
    case 'cancel': {
      if (!first) throw new UsageError('Which charge? For example: swipe cancel pi_...')
      const p = await swipe.paymentIntents.cancel(first)
      show(p, () => [`Cancelled. ${money(p.amount, p.asset)} can no longer be paid.`])
      return 0
    }
    case 'invoice': {
      const to = str('to')
      const due = str('due')
      const lines = (values.line as string[] | undefined) ?? []
      if (!to || !due || !lines.length)
        throw new UsageError(
          'An invoice needs --to, --due and at least one --line. For example:\n' +
            '  swipe invoice --to "Kola Foods" --due 2027-01-15 --line "Bread, 6, 0.50"',
        )
      const inv = await swipe.invoices.create(
        {
          customer: { name: to, email: str('email') },
          lines: lines.map(parseLine),
          due_date: due,
          asset: asset(values.asset),
          memo: str('memo'),
        },
        { idempotencyKey: str('id') ?? randomUUID() },
      )
      if (!values.json)
        io.log(
          `${inv.number} for ${inv.customer.name}: ${money(inv.amount, inv.asset)}, due ${inv.due_date}`,
        )
      show(inv, () => [inv.checkout_url])
      return 0
    }
    case 'link': {
      if (!first)
        throw new UsageError('What is it for? For example: swipe link "Logo design" --amount 350')
      const l = await swipe.links.create(
        { title: first, amount: str('amount'), note: str('note'), asset: asset(values.asset) },
        { idempotencyKey: str('id') ?? randomUUID() },
      )
      if (!values.json)
        io.log(
          `${l.title}: ${l.amount ? `${money(l.amount, l.asset)} each` : 'they choose how much'}`,
        )
      show(l, () => [l.url])
      return 0
    }
    case 'links': {
      const r = await swipe.links.list()
      list(
        r.data,
        r.data.map((l) => [
          l.title,
          l.amount ? money(l.amount, l.asset) : 'any amount',
          l.active ? 'on' : 'off',
          `${l.paid_count} paid, ${money(l.paid_amount, l.asset)}`,
          l.url,
        ]),
        'No payment links yet.',
      )
      return 0
    }
    case 'invoices': {
      const r = await swipe.invoices.list()
      list(r.data, r.data.map(invoiceRow), 'No invoices yet.')
      return 0
    }
    case 'payout': {
      if (!first) throw new UsageError('Which file? For example: swipe payout staff.csv')
      let csv: string
      try {
        csv = readFileSync(first, 'utf8')
      } catch {
        throw new UsageError(`Can't read ${first}.`)
      }
      const p = await swipe.payouts.create({ csv, name: str('name'), asset: asset(values.asset) })
      if (!values.json) {
        for (const l of table(p.lines.map((x) => [x.label ?? '', money(x.amount, p.asset), x.to])))
          io.log(l)
        io.log(
          `${money(p.amount, p.asset)} to ${p.line_count}. Nothing has moved: the owner signs it here:`,
        )
      }
      show(p, () => [p.dashboard_url])
      return 0
    }
    case 'payouts': {
      const r = await swipe.payouts.list()
      list(r.data, r.data.map(payoutRow), 'No payouts yet.')
      return 0
    }
    case 'keys': {
      const r = await swipe.keys.list()
      if (r.all_frozen && !values.json) io.log('Every key is frozen.')
      list(r, r.data.map(keyRow), 'No keys yet. The owner makes them in the dashboard: Keys.')
      return 0
    }
    case 'asks': {
      const r = await swipe.approvals.list({ status: 'pending' })
      list(
        r.data,
        r.data.map((a) => [a.key.name, money(a.amount, a.asset), `to ${a.to}`, a.note ?? '']),
        'Nothing is waiting.',
      )
      return 0
    }
    default: {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      const [b, s] = await Promise.all([swipe.business.retrieve(), swipe.summary(tz)])
      show({ business: b, summary: s }, () => [
        `${b.name} took ${money(fromBaseUnits(BigInt(s.today.total_units)))} today, in ${s.today.count} ${
          s.today.count === 1 ? 'payment' : 'payments'
        }.`,
        ...(s.open_intents ? [`${s.open_intents} still waiting to be paid.`] : []),
      ])
      return 0
    }
  }
}
