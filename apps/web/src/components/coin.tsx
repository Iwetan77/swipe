/** A plain gold coin with a dotted rim and a shine, in the same ink outline as everything else. */
export function Coin({ size = 64, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="32" cy="34.5" r="26" fill="var(--ink)" />
      <circle cx="32" cy="31" r="26" fill="var(--gold)" stroke="var(--ink)" strokeWidth="3" />
      <circle
        cx="32"
        cy="31"
        r="19"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeDasharray="0.1 4.4"
        strokeLinecap="round"
      />
      <path
        d="M17 18a17 17 0 0 1 6-6"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        opacity=".8"
        fill="none"
      />
    </svg>
  )
}
