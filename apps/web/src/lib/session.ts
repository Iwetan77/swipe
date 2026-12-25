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

/** Live events for the signed-in business (Server-Sent Events through the proxy). */
export function useEvents(on: (type: string, data: unknown) => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const es = new EventSource('/api/swipe/v1/events')
    const types = [
      'payment_intent.created',
      'payment_intent.paid',
      'payment_intent.canceled',
      'payment.wrong_amount',
      'payment.wrong_token',
      'approval_request.created',
      'approval_request.approved',
      'approval_request.declined',
    ]
    const handlers = types.map((t) => {
      const h = (e: MessageEvent) => on(t, JSON.parse(e.data))
      es.addEventListener(t, h)
      return [t, h] as const
    })
    return () => {
      for (const [t, h] of handlers) es.removeEventListener(t, h)
      es.close()
    }
  }, [enabled, on])
}
