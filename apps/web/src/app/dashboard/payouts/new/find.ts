import { api, type Recipient, SwipeApiError } from '@/lib/api'

/** What is known about an address before anyone is paid. */
export interface Found {
  who?: Recipient
  /** Money sent here would be lost, so it can't go on the list. */
  stop?: string
  /** This line would be refused and its money stay put, so the owner may still go on. */
  warn?: string
}

const known = new Map<string, Found>()
const asked = new Map<string, Promise<Found>>()
let busy = 0
const waiting: (() => void)[] = []

export const knownPayee = (to: string) => known.get(to.toUpperCase())

async function ask(to: string): Promise<Found> {
  // A long list asks a few at a time.
  if (busy >= 4) await new Promise<void>((go) => waiting.push(go))
  busy++
  try {
    const who = await api<Recipient>(`/v1/recipients/${encodeURIComponent(to)}`)
    known.set(to, { who })
  } catch (err) {
    if (!(err instanceof SwipeApiError) || err.status !== 422) return {}
    known.set(
      to,
      err.code === 'no_account' || err.code === 'no_usdc'
        ? { warn: err.message }
        : { stop: err.message },
    )
  } finally {
    busy--
    waiting.shift()?.()
  }
  return known.get(to) ?? {}
}

/** Who is at an address. Asked once; a look that didn't get an answer can be asked again. */
export function findPayee(address: string): Promise<Found> {
  const to = address.toUpperCase()
  const already = known.get(to)
  if (already) return Promise.resolve(already)
  const now =
    asked.get(to) ??
    ask(to).finally(() => {
      asked.delete(to)
    })
  asked.set(to, now)
  return now
}
