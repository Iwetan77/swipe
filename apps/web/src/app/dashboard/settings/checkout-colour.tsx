'use client'

import { useId, useState } from 'react'
import { useShopBusiness } from '@/components/shell'
import { api, type Business, SwipeApiError } from '@/lib/api'
import { asColour, brandStyle, SWIPE_COLOUR } from '@/lib/brand'

const COLOURS: [name: string, colour: string][] = [
  ['Swipe orange', SWIPE_COLOUR],
  ['Ink', '#16120e'],
  ['Red', '#c8102e'],
  ['Green', '#0b6e4f'],
  ['Blue', '#1d4ed8'],
  ['Purple', '#6b2fb3'],
  ['Pink', '#f472b6'],
  ['Yellow', '#ffc93c'],
]

/** The colour of the page where customers pay, with that page beside it as it will look. */
export function CheckoutColour() {
  const id = useId()
  const business = useShopBusiness()
  const [saved, setSaved] = useState(business.brand_color ?? SWIPE_COLOUR)
  const [typed, setTyped] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const colour = asColour(typed)

  const pick = (c: string) => {
    setTyped(c)
    setSaid(null)
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!colour || busy) return
    setBusy(true)
    setSaid(null)
    try {
      const b = await api<Business>('/v1/business', {
        method: 'PATCH',
        json: { brand_color: colour === SWIPE_COLOUR ? null : colour },
      })
      const now = b.brand_color ?? SWIPE_COLOUR
      setSaved(now)
      setTyped(now)
      setSaid({ ok: true, text: 'Saved. Customers see it from now on.' })
    } catch (err) {
      setSaid({
        ok: false,
        text: err instanceof SwipeApiError ? err.message : 'Could not save it. Try again.',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel cocol" aria-labelledby={`${id}-h`}>
      <form onSubmit={save}>
        <div>
          <h2 id={`${id}-h`}>Checkout colour</h2>
          <p className="settings-quiet">The page your customers pay on, in your own colour.</p>
        </div>
        <fieldset className="cocol-picks">
          <legend className="vh">Pick a colour</legend>
          {COLOURS.map(([name, c]) => (
            <button
              key={c}
              type="button"
              aria-label={name}
              aria-pressed={colour === c}
              style={{ background: c }}
              onClick={() => pick(c)}
            />
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor={`${id}-own`}>Your own colour</label>
          <div className="cocol-own">
            <input
              type="color"
              aria-label="Choose from a palette"
              value={colour ?? saved}
              onChange={(e) => pick(e.target.value)}
            />
            <input
              id={`${id}-own`}
              value={typed}
              onChange={(e) => pick(e.target.value)}
              aria-invalid={!colour}
              aria-describedby={`${id}-said`}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={9}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!colour || colour === saved || busy}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
        <p
          id={`${id}-said`}
          className={said && !said.ok ? 'error' : 'settings-quiet cocol-said'}
          role="status"
        >
          {said?.text ?? (colour ? '' : 'Write it like #1d4ed8.')}
        </p>
      </form>
      <div className="cocol-view" style={brandStyle(colour ?? saved)} aria-hidden="true">
        <div className="cocol-top">
          <span>
            Pay <b>{business.name}</b>
          </span>
          <strong>$12.50</strong>
        </div>
        <div className="cocol-sheet">
          <span className="cocol-swipe">
            <i />
            Swipe to pay
          </span>
          <small>Powered by Swipe</small>
        </div>
      </div>
    </section>
  )
}
