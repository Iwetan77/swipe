'use client'

import { Icon } from '@swipe/ui'
import { useState } from 'react'
import { copyText } from '@/lib/copy-text'

/** Code to paste, with one press to copy it. */
export function Snippet({ name, code }: { name: string; code: string }) {
  const [done, setDone] = useState(false)
  return (
    <figure className="dev-code">
      <figcaption>
        {name}
        <button
          type="button"
          aria-label={`Copy the code: ${name.toLowerCase()}`}
          onClick={async () => {
            if (!(await copyText(code))) return
            setDone(true)
            setTimeout(() => setDone(false), 1600)
          }}
        >
          <Icon name={done ? 'check' : 'copy'} size={16} />
          <span aria-live="polite">{done ? 'Copied' : 'Copy'}</span>
        </button>
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls, so the keyboard needs to reach it */}
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </figure>
  )
}
