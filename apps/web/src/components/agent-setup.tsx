'use client'

import { useEffect, useState } from 'react'
import { copyText } from '@/lib/copy-text'
import { Check, Copy } from './icons'

/**
 * What an AI app needs to pay with a key: one block to paste into its MCP settings. The secret is
 * hidden on screen and included in what's copied; without one, there is a gap to fill in.
 */
export function AgentSetup({ secret }: { secret?: string }) {
  const [site, setSite] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => setSite(window.location.origin), [])
  const setup = (key: string) =>
    JSON.stringify(
      {
        mcpServers: {
          swipe: {
            command: 'npx',
            args: ['-y', `${site}/swipe.tgz`, 'mcp'],
            env: { SWIPE_KEY: key, SWIPE_API_URL: site },
          },
        },
      },
      null,
      2,
    )
  return (
    <div className="agent-setup">
      <button
        type="button"
        className="btn btn-primary btn-small"
        onClick={async () => {
          if (!(await copyText(setup(secret ?? 'the key’s secret')))) return
          setDone(true)
          setTimeout(() => setDone(false), 1600)
        }}
      >
        {done ? <Check size={18} /> : <Copy size={18} />}
        <span aria-live="polite">{done ? 'Copied' : 'Copy the setup'}</span>
      </button>
      <details>
        <summary>See what’s copied</summary>
        <pre className="mono">{setup(secret ? `${secret.slice(0, 6)}…` : 'the key’s secret')}</pre>
      </details>
    </div>
  )
}
