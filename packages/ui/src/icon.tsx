import { glyphs } from './glyphs'

const swipeGlyphs = {
  // A gear: eight flat-topped teeth around a hub.
  settings: [
    'M19.07 9.81l2.39.57v3.24l-2.39.57-.52 1.26 1.29 2.09-2.3 2.3-2.09-1.29-1.26.52-.57 2.39h-3.24l-.57-2.39-1.26-.52-2.09 1.29-2.3-2.3 1.29-2.09-.52-1.26-2.39-.57v-3.24l2.39-.57.52-1.26-1.29-2.09 2.3-2.3 2.09 1.29 1.26-.52.57-2.39h3.24l.57 2.39 1.26.52 2.09-1.29 2.3 2.3-1.29 2.09z',
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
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
