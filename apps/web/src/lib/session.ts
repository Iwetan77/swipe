'use client'

import { useEffect, useState } from 'react'
import type { Business } from './api'

/** The signed-in business, or null when signed out. Undefined while loading. */
export function useBusiness() {
  const [business, setBusiness] = useState<Business | null | undefined>(undefined)
  useEffect(() => {
    fetch('/api/session', { cache: 'no-store' })
      .then(async (r) => (r.ok ? ((await r.json()) as { business: Business }).business : null))
      .then(setBusiness, () => setBusiness(null))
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
