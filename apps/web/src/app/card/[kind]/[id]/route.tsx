import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import type { CheckoutView, PayLinkView, PublicLink } from '@/lib/api'
import { dollars, each, sign } from '@/lib/format'
import { readPublic } from '@/lib/read-public'
import { CARD, type Ticket, TicketCard } from '../../ticket'

const FONTS = [
  ['Bricolage', 'bricolage-800-latin', 800],
  ['BricolageMore', 'bricolage-800-more', 800],
  ['BricolageExt', 'bricolage-800-ext', 800],
  ['Instrument', 'instrument-600-latin', 600],
  ['InstrumentExt', 'instrument-600-ext', 600],
] as const

let fonts: Promise<{ name: string; data: Buffer; weight: 600 | 800 }[]> | undefined
const loadFonts = () => {
  fonts ??= Promise.all(
    FONTS.map(async ([name, file, weight]) => ({
      name,
      weight,
      data: await readFile(join(process.cwd(), 'assets/fonts', `${file}.ttf`)),
    })),
  )
  return fonts
}

const money = (v: { amount: string | null; asset: string }) =>
  v.amount === null ? null : `${sign(v.asset)}${dollars(v.amount)}`

const checkoutState = (s: CheckoutView['status']) =>
  s === 'paid' ? 'paid' : s === 'requires_payment' ? 'open' : 'closed'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })

async function ticketFor(kind: string, id: string, network?: string): Promise<Ticket | null> {
  if (kind === 'pay' || kind === 'receipt') {
    const v = await readPublic<CheckoutView>(`/v1/checkout/${id}`, network)
    return (
      v && {
        who: v.business.name,
        amount: money(v),
        note: v.description,
        state: checkoutState(v.status),
        colour: v.appearance?.color,
        bar: kind === 'receipt' && v.paid_at ? `Paid on ${day(v.paid_at)}` : undefined,
      }
    )
  }
  if (kind === 'l') {
    const v = await readPublic<PublicLink>(`/v1/l/${id}`, network)
    return (
      v && {
        who: v.business.name,
        amount: v.every ? `${money(v)} ${each(v.every)}` : money(v),
        note: v.title,
        state: v.active ? 'open' : 'closed',
      }
    )
  }
  if (kind === 'p') {
    const v = await readPublic<PayLinkView>(`/v1/pay_links/${id}`, network)
    return (
      v && {
        who: v.business.name,
        amount: money(v),
        asker: { name: v.from_name, note: v.note },
        state: v.status === 'paid' ? 'paid' : v.status === 'active' ? 'open' : 'closed',
      }
    )
  }
  if (kind === 'to')
    return {
      who: 'Got something for me?',
      amount: 'Send me money',
      state: 'open',
      bar: 'Swipe to send',
    }
  return null
}

/** The picture of one pay link, for the chat it is sent in. */
export async function GET(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await ctx.params
  const network = new URL(req.url).searchParams.get('network') ?? undefined
  const ticket = await ticketFor(kind, encodeURIComponent(id), network)
  // Nothing to draw: the site's own picture is better than a broken one.
  if (!ticket) return Response.redirect(new URL('/opengraph-image.png', req.url), 302)
  return new ImageResponse(<TicketCard {...ticket} />, {
    ...CARD,
    fonts: await loadFonts(),
    headers: { 'cache-control': 'public, max-age=60' },
  })
}
