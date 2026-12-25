'use client'

import { network } from '@swipe/chain/browser'
import { useEffect, useState } from 'react'
import { copyText } from '@/lib/copy-text'
import { CopyValue } from './copy'
import { Qr } from './qr'

/**
 * A code a friend points their camera at. It opens Swipe on their phone with this account already
 * filled in, so nobody types an address, and there is no scanner to build or install.
 */
export function ReceiveMoney({ account }: { account: string }) {
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const net = network.name === 'mainnet' ? '&network=mainnet' : ''
    setLink(`${location.origin}/wallet?to=${account}${net}`)
  }, [account])
  if (!link) return null
  return (
    <div className="sendm">
      <p className="sendm-who">
        Let them scan this with their camera, or send them the link. The money lands here.
      </p>
      <Qr value={link} label="QR code that lets someone send you money" size={208} />
      <CopyValue
        label="Your link"
        value={link}
        display={`${new URL(link).host}/wallet?to=${account.slice(0, 4)}…${account.slice(-4)}`}
      />
      <button
        type="button"
        className="btn btn-primary btn-block"
        onClick={async () => {
          if (navigator.share)
            await navigator.share({ title: 'Send me money on Swipe', url: link }).catch(() => {})
          else if (await copyText(link)) {
            setCopied(true)
            setTimeout(() => setCopied(false), 1600)
          }
        }}
      >
        {copied ? 'Copied' : 'Share the link'}
      </button>
    </div>
  )
}
