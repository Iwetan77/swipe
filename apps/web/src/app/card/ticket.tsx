import { contrast, SWIPE_COLOUR, wordsOn } from '@/lib/brand'

/*
 * The picture a chat app shows under a pay link: the ticket itself, with who is asking and for how
 * much, and the swipe bar caught halfway. Drawn by next/og, which knows flexbox and not much else,
 * so every shape is one SVG and the words sit on top of it.
 */

export const CARD = { width: 1200, height: 630 }

export interface Ticket {
  /** The business being paid. */
  who: string
  /** "$12.50", or null when the payer chooses. Any short words will do. */
  amount: string | null
  /** What it's for. */
  note?: string | null
  /** Someone asking another person to pay it for them. */
  asker?: { name: string; note: string | null } | null
  state: 'open' | 'paid' | 'closed'
  /** On the swipe bar, or beside the tick once it's paid. */
  bar?: string
  /** The colour of the app it was opened from, which isn't dressed as Swipe. */
  colour?: string
}

const INK = '#16120e'
const PAPER = '#fffdf9'
const GOLD = '#ffc93c'
const GREEN = '#0b7a45'

const T = { x: 64, y: 58, w: 1072, h: 506, tear: 326, r: 40, notch: 26 }
const BAR = { x: 44, y: 366, w: 984, h: 104, thumb: 430 }

/** The ticket's outline, with a half circle bitten out of each side where it tears. */
const outline = () => {
  const { w, h, r, tear, notch } = T
  return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${tear - notch}A${notch} ${notch} 0 0 0 ${w} ${tear + notch}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${tear + notch}A${notch} ${notch} 0 0 0 0 ${tear - notch}V${r}A${r} ${r} 0 0 1 ${r} 0Z`
}

function scene({ state, colour }: Ticket) {
  const top = state === 'closed' ? '#d9cfc0' : (colour ?? SWIPE_COLOUR)
  const bar = state === 'paid' ? GREEN : state === 'closed' ? '#efe6d8' : top
  const ground = colour
    ? `<rect width="1200" height="630" fill="#f3efe8"/>`
    : `<rect width="1200" height="630" fill="${GOLD}"/><path d="${Array.from({ length: 16 }, (_, i) => `M${i * 130 - 700} 630l630-630h65l-630 630z`).join('')}" fill="#ffe08f"/>`
  const { x, y, w, h, thumb } = BAR
  const moving =
    state === 'open'
      ? `<path d="M${x + thumb} ${y}H${x + w - 28}a28 28 0 0 1 28 28V${y + h - 28}a28 28 0 0 1-28 28H${x + thumb}z" fill="${INK}"/>
         <path d="M${x + 70} ${y + 34}H${x + thumb - 150}M${x + 150} ${y + 52}H${x + thumb - 110}M${x + 100} ${y + 70}H${x + thumb - 170}" stroke="${INK}" stroke-width="7" stroke-linecap="round" opacity=".28"/>
         <path d="M${x + w - 100} ${y + 36}l16 16-16 16M${x + w - 72} ${y + 36}l16 16-16 16" fill="none" stroke="${contrast(top, INK) > 3.5 ? top : PAPER}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`
      : ''
  const coin =
    colour || state === 'closed'
      ? ''
      : `<g transform="translate(948 12) rotate(12 106 106) scale(3.3)"><circle cx="32" cy="35.5" r="26" fill="${INK}"/><circle cx="32" cy="31" r="26" fill="${GOLD}" stroke="${INK}" stroke-width="2.6"/><circle cx="32" cy="31" r="19" fill="none" stroke="${INK}" stroke-width="2" stroke-dasharray="0.1 4.4" stroke-linecap="round"/><path d="M17 18a17 17 0 0 1 6-6" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".85" fill="none"/></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">${ground}
    <g transform="rotate(-2 600 315)"><g transform="translate(${T.x} ${T.y})">
      <path d="${outline()}" fill="${INK}" transform="translate(10 16)"/>
      <path d="${outline()}" fill="${PAPER}"/>
      <clipPath id="c"><path d="${outline()}"/></clipPath>
      <rect width="${T.w}" height="${T.tear}" fill="${top}" clip-path="url(#c)"/>
      <path d="M${T.notch + 18} ${T.tear}H${T.w - T.notch - 14}" stroke="${INK}" stroke-width="7" stroke-dasharray="1 20" stroke-linecap="round"/>
      <path d="${outline()}" fill="none" stroke="${INK}" stroke-width="8"/>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="${bar}"/>${moving}
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="28" fill="none" stroke="${INK}" stroke-width="7"/>
      ${state === 'open' ? `<g transform="translate(${x + thumb - 66} ${y - 13})"><rect y="8" width="132" height="130" rx="32" fill="${INK}"/><rect width="132" height="130" rx="32" fill="${top}" stroke="${INK}" stroke-width="8"/><path d="M40 65h50M70 42l24 23-24 23" fill="none" stroke="${wordsOn(top)}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></g>` : ''}
    </g></g>${coin}</svg>`
}

/** As big as it can be on one line: the letters are about this wide for their height. */
const fit = (text: string, width: number, most: number, wide = 0.5) =>
  Math.round(Math.min(most, width / (Math.max(1, [...text].length) * wide)))

const line = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

export function TicketCard(t: Ticket) {
  const top = t.state === 'closed' ? '#d9cfc0' : (t.colour ?? SWIPE_COLOUR)
  const words = wordsOn(top)
  const amount = t.amount ?? 'You choose'
  const head = t.asker ? `${t.asker.name} asked you to pay` : t.who
  const under = t.asker
    ? [t.asker.note ? `“${t.asker.note}”` : null, t.who].filter(Boolean).join('  ·  ')
    : t.note
  const said =
    t.bar ?? { open: 'Swipe to pay', paid: 'Paid', closed: 'This one has closed' }[t.state]
  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', position: 'relative' }}>
      {/* biome-ignore lint/performance/noImgElement: a drawing inside a drawing, not a page */}
      <img
        alt=""
        width={CARD.width}
        height={CARD.height}
        src={`data:image/svg+xml;base64,${Buffer.from(scene(t)).toString('base64')}`}
      />
      <div
        style={{
          position: 'absolute',
          left: T.x,
          top: T.y,
          width: T.w,
          height: T.h,
          display: 'flex',
          transform: 'rotate(-2deg)',
          fontFamily: 'Bricolage, BricolageMore, BricolageExt',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 48,
            top: 0,
            width: T.w - 96,
            height: T.tear,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            color: words,
          }}
        >
          <div style={{ ...line, width: 830, fontSize: fit(head, 830, 64), lineHeight: 1.15 }}>
            {head}
          </div>
          <div
            style={{
              ...line,
              fontSize: fit(amount, 890, under ? 166 : 216),
              lineHeight: 1,
              letterSpacing: '-0.045em',
            }}
          >
            {amount}
          </div>
          {under ? (
            <div
              style={{
                ...line,
                width: T.w - 110,
                fontFamily: 'Instrument, InstrumentExt',
                fontSize: 36,
                lineHeight: 1.25,
              }}
            >
              {under}
            </div>
          ) : null}
        </div>
        <div
          style={{
            position: 'absolute',
            left: t.state === 'open' ? BAR.x + BAR.thumb + 66 : BAR.x,
            top: BAR.y,
            width: t.state === 'open' ? BAR.w - BAR.thumb - 170 : BAR.w,
            height: BAR.h,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 50,
            color: t.state === 'closed' ? INK : PAPER,
          }}
        >
          {t.state === 'paid' ? (
            // biome-ignore lint/a11y/noSvgWithoutTitle: part of one picture, which has its own words
            <svg width="60" height="60" viewBox="0 0 24 24" style={{ marginRight: 14 }}>
              <path
                d="M4 12.5l5.5 5.5L20 6.5"
                fill="none"
                stroke={PAPER}
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : null}
          {said}
        </div>
      </div>
    </div>
  )
}
