import { glyphs } from '../lib/glyphs'

/** Swipe's own drawings, added during the hackathon. */
const swipeGlyphs = {
  // A cog: a ring with eight teeth.
  settings: [
    'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
    'M12 2.5v3',
    'M12 18.5v3',
    'M2.5 12h3',
    'M18.5 12h3',
    'M5.3 5.3l2.1 2.1',
    'M16.6 16.6l2.1 2.1',
    'M5.3 18.7l2.1-2.1',
    'M16.6 7.4l2.1-2.1',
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
