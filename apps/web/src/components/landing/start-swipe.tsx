'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { SwipeToPay } from '@/components/swipe'

/** The last control on the landing page is the gesture itself: it opens the set-up page. */
export function StartSwipe({ href, label }: { href: string; label: string }) {
  const router = useRouter()
  const [going, setGoing] = useState(false)
  return (
    <SwipeToPay
      label={label}
      hint="Let go to start"
      busyLabel="Opening…"
      doneLabel="Opening…"
      verb="start"
      phase={going ? 'busy' : 'idle'}
      onCommit={() => {
        setGoing(true)
        router.push(href)
      }}
    />
  )
}
