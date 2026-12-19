/** The Swipe wordmark: the name, with a card-edge perforation struck through by one stroke. */
export function SwipeMark({ className }: { className?: string }) {
  return (
    <span className={`mark ${className ?? ''}`}>
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false">
        <rect x="1" y="4" width="20" height="14" rx="3" fill="currentColor" opacity="0.22" />
        <path d="M3 15.5L19 6.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      Swipe
    </span>
  )
}
