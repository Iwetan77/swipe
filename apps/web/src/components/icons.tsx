import type { SVGProps } from 'react'

/* One stroke icon set for Swipe: 24px grid, 1.75 stroke, round joins. */

type P = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 20, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const ArrowRight = (p: P) => (
  <Svg {...p}>
    <path d="M4 12h15M13 6l6 6-6 6" />
  </Svg>
)
export const Check = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 12.5l5 5L19.5 7" />
  </Svg>
)
export const Copy = (p: P) => (
  <Svg {...p}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
  </Svg>
)
export const External = (p: P) => (
  <Svg {...p}>
    <path d="M14 4.5h5.5V10M19.5 4.5L11 13M17 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H10" />
  </Svg>
)
export const Backspace = (p: P) => (
  <Svg {...p}>
    <path d="M8.5 5h10.5a1.5 1.5 0 0 1 1.5 1.5v11a1.5 1.5 0 0 1-1.5 1.5H8.5L3 12z" />
    <path d="M11.5 9.5l5 5M16.5 9.5l-5 5" />
  </Svg>
)
export const Fingerprint = (p: P) => (
  <Svg {...p}>
    <path d="M7 19.5c1.2-2 1.8-4.4 1.8-7a3.2 3.2 0 0 1 6.4 0c0 1.4-.1 2.8-.4 4.1" />
    <path d="M4.6 15.8c.5-1 .8-2.2.8-3.3a6.6 6.6 0 0 1 13.2 0c0 3-.5 5.7-1.5 8" />
    <path d="M12 12.5c0 3-.7 5.8-2 8.2" />
  </Svg>
)
export const Wallet = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 7.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6.5A1.5 1.5 0 0 1 5.5 5h11" />
    <circle cx="16" cy="13.5" r="1" fill="currentColor" stroke="none" />
  </Svg>
)
export const Bank = (p: P) => (
  <Svg {...p}>
    <path d="M3.5 9.5L12 4l8.5 5.5zM5.5 9.5v8M10 9.5v8M14 9.5v8M18.5 9.5v8M3.5 20h17M4.5 17.5h15" />
  </Svg>
)
export const Qr = (p: P) => (
  <Svg {...p}>
    <path d="M4.5 4.5h5v5h-5zM14.5 4.5h5v5h-5zM4.5 14.5h5v5h-5zM14.5 14.5h2v2M19.5 14.5v5h-5M12 5v3M12 12h.01M5 12h3M16 12h3.5" />
  </Svg>
)
export const Plus = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)
export const Sun = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
  </Svg>
)
export const Moon = (p: P) => (
  <Svg {...p}>
    <path d="M20 13.5A8 8 0 0 1 10.5 4a8 8 0 1 0 9.5 9.5z" />
  </Svg>
)
/** A phone being shaken. */
export const PhoneShake = (p: P) => (
  <Svg {...p}>
    <rect x="8" y="4" width="8" height="16" rx="2" />
    <path d="M11.5 17h1M4.5 8.5l-1.5 2 1.5 2-1.5 2M19.5 9.5l1.5 2-1.5 2 1.5 2" />
  </Svg>
)
