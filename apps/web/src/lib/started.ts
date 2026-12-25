/**
 * People leave the checkout to send naira or coins and come back, so the payment they started for
 * each charge is kept in the browser.
 */
const started = (kind: 'crypto' | 'naira') => {
  const key = (charge: string) => `swipe.${kind}.${charge}`
  return {
    get: (charge: string) => {
      try {
        return localStorage.getItem(key(charge))
      } catch {
        return null
      }
    },
    set: (charge: string, payment: string | null) => {
      try {
        if (payment) localStorage.setItem(key(charge), payment)
        else localStorage.removeItem(key(charge))
      } catch {}
    },
  }
}

export const startedCrypto = started('crypto')
export const startedNaira = started('naira')
