'use client'

import { useState } from 'react'
import { copyText } from '@/lib/copy-text'
import { Check, Copy } from './icons'

/** A value you can copy with one tap. Says "Copied" for a moment, to screen readers too. */
export function CopyValue({
  value,
  label,
  display,
}: {
  value: string
  label: string
  display?: string
}) {
  const [done, setDone] = useState(false)
  return (
    <div className="copy" data-value={value}>
      <span className="copy-label">{label}</span>
      <span className="copy-value mono">{display ?? value}</span>
      <button
        type="button"
        className="copy-btn"
        onClick={async () => {
          if (!(await copyText(value))) return
          setDone(true)
          setTimeout(() => setDone(false), 1600)
        }}
        aria-label={`Copy ${label.toLowerCase()}`}
      >
        {done ? <Check size={18} /> : <Copy size={18} />}
        <span aria-live="polite">{done ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  )
}
