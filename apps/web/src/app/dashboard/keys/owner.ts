'use client'

import { useEffect, useState } from 'react'
import { SwipeApiError } from '@/lib/api'
import { connectSaved, type Wallet } from '@/lib/wallet'

/**
 * The owner's passkey account in this browser. Keys are added, frozen and approved with it, so
 * those actions only work on the device that made the account.
 */
export function useOwnerWallet(account: string) {
  const [wallet, setWallet] = useState<Wallet | null | undefined>(undefined)
  useEffect(() => {
    connectSaved()
      .then((w) => setWallet(w && w.contractId === account ? w : null))
      .catch(() => setWallet(null))
  }, [account])
  return wallet
}

/** Words for whatever went wrong, for a person. */
export function problemText(err: unknown): string {
  if (err instanceof SwipeApiError) return err.message
  // Wallet kits and RPCs also throw plain objects and strings; never show "[object Object]".
  console.warn('key change failed', err)
  const said = (err as { message?: unknown } | null)?.message
  const m = typeof said === 'string' ? said : typeof err === 'string' ? err : ''
  if (!m) return 'The chain did not take this change. Nothing changed; try again.'
  if (/NotAllowedError|cancel|abort/i.test(m)) return 'The passkey was cancelled. Nothing changed.'
  return m.length > 160 ? 'The chain refused this change. Nothing changed.' : m
}

export const KIND = {
  staff: { icon: 'user', noun: 'Staff key', sub: 'For someone at the counter or on the road' },
  agent: { icon: 'code', noun: 'Agent key', sub: 'For an AI agent paying APIs and suppliers' },
  card: { icon: 'card', noun: 'Card', sub: 'A spending card with a hard cap' },
} as const

export const PERIOD = { day: 'a day', week: 'a week', month: 'a month' } as const
export const PERIOD_WORD = { day: 'today', week: 'this week', month: 'this month' } as const
