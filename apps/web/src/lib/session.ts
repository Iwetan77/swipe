'use client'

import { useEffect, useState } from 'react'
import type { Business } from './api'
import { untilLoaded } from './until-loaded'

/**
 * The signed-in business, or null when signed out. Undefined while loading, which includes while
 * Swipe can't be reached: an owner must not be offered a new business because of a bad moment.
 */
export function useBusiness() {
  const [business, setBusiness] = useState<Business | null | undefined>(undefined)
  useEffect(() => {
    return untilLoaded(
      async () => {
        const r = await fetch('/api/session', { cache: 'no-store' })
        if (r.status === 401) return null
        if (!r.ok) throw new Error(`the session answered ${r.status}`)
        return ((await r.json()) as { business: Business }).business
      },
      setBusiness,
      () => setBusiness(null),
    )
  }, [])
  return business
}

const EVENTS = [
  'payment_intent.created',
  'payment_intent.paid',
  'payment_intent.canceled',
  'payment.duplicate',
  'payment.wrong_amount',
  'payment.wrong_token',
  'payment.expired',
  'payment.canceled',
  'refund.requested',
  'refund.sent',
  'refund.canceled',
  'subscription.started',
  'subscription.past_due',
  'subscription.ended',
  'approval_request.created',
  'approval_request.approved',
  'approval_request.declined',
]

/**
 * Live events for the signed-in business (Server-Sent Events through the proxy). After a gap comes
 * one called 'missed', with nothing in it: whatever happened meanwhile has to be read again.
 */
export function useEvents(on: (type: string, data: unknown) => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let es: EventSource
    let again: ReturnType<typeof setTimeout> | undefined
    let gap = false
    const open = () => {
      es = new EventSource('/api/swipe/v1/events')
      for (const t of EVENTS)
        es.addEventListener(t, (e) => on(t, JSON.parse((e as MessageEvent).data)))
      es.onopen = () => {
        if (gap) on('missed', {})
        gap = false
      }
      es.onerror = () => {
        gap = true
        // A dropped line comes back by itself. One that got an error page instead never does.
        if (es.readyState !== EventSource.CLOSED) return
        clearTimeout(again)
        again = setTimeout(open, 4000)
      }
    }
    open()
    return () => {
      clearTimeout(again)
      es.close()
    }
  }, [enabled, on])
}
