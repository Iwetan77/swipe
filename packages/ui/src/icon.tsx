import { glyphs } from './glyphs'

const swipeGlyphs = {
  // A gear: eight flat-topped teeth around a hub.
  settings: [
    'M19.07 9.81l2.39.57v3.24l-2.39.57-.52 1.26 1.29 2.09-2.3 2.3-2.09-1.29-1.26.52-.57 2.39h-3.24l-.57-2.39-1.26-.52-2.09 1.29-2.3-2.3 1.29-2.09-.52-1.26-2.39-.57v-3.24l2.39-.57.52-1.26-1.29-2.09 2.3-2.3 2.09 1.29 1.26-.52.57-2.39h3.24l.57 2.39 1.26.52 2.09-1.29 2.3 2.3-1.29 2.09z',
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  ],
  // A sheet with a folded corner and two lines of text.
  invoice: [
    'M14.5 3.5h-8a1.5 1.5 0 0 0-1.5 1.5v14a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5V7.5z',
    'M14.5 3.5v4h4',
    'M8.5 12.5h7',
    'M8.5 16h4.5',
  ],
  // Two links of a chain, joined on the diagonal.
  link: [
    'M10 14a4 4 0 0 0 5.66 0l3.17-3.17a4 4 0 0 0-5.66-5.66l-1.42 1.42',
    'M14 10a4 4 0 0 0-5.66 0l-3.17 3.17a4 4 0 0 0 5.66 5.66l1.42-1.42',
  ],
  // The download arrow turned round: a file going up.
  upload: ['M12 15.5V4', 'M7 8.5l5-5 5 5', 'M4.5 20h15'],
  // One line in, three out: money fanning out to several people.
  payout: [
    'M3.5 12H9',
    'M9 12c3.5 0 4.5-5.5 9-5.5',
    'M9 12h9',
    'M9 12c3.5 0 4.5 5.5 9 5.5',
    'M16 4.5l2 2-2 2',
    'M16 10l2 2-2 2',
    'M16 15.5l2 2-2 2',
  ],
} as const

const drawings: Record<string, readonly string[]> = { ...glyphs, ...swipeGlyphs }

export type IconName = keyof typeof glyphs | keyof typeof swipeGlyphs

/**
 * A line icon on a 24-unit grid, stroked in the text colour so it follows whatever it sits in.
 * Decorative: the control around it carries the label.
 */
export function Icon(props: { name: IconName; size?: number; color?: string }) {
  const size = props.size ?? 20
  const paths = drawings[props.name] ?? []
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={props.color ?? 'currentColor'}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
