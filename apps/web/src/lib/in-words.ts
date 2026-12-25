import { SwipeApiError } from './api'
import { NotChecked } from './focus'

/** What went wrong while paying, as a person would say it. */
export function inWords(err: unknown): string {
  if (err instanceof SwipeApiError || err instanceof NotChecked) return err.message
  const m = err instanceof Error ? err.message : String(err)
  if (/not supported|PublicKeyCredential/i.test(m))
    return 'This browser cannot make passkeys. Pay from a Stellar wallet instead.'
  // Libraries talk about addresses and indexers. A person gets words they can use.
  if (!m || m.length > 140 || /[CG][A-Z2-7]{55}|XDR|RPC/.test(m)) {
    console.warn(err)
    return 'Something went wrong on our side. Nothing was taken. Try again.'
  }
  return m
}
