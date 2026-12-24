'use client'

import { Icon } from '@swipe/ui'
import Link from 'next/link'
import { useCallback, useEffect, useId, useState } from 'react'
import { CopyValue } from '@/components/copy'
import { type AppKey, api, type Business, SwipeApiError } from '@/lib/api'
import { ago } from '@/lib/format'
import { useBusiness } from '@/lib/session'

const said = (err: unknown) =>
  err instanceof SwipeApiError ? err.message : 'That didn’t work. Try again.'

/** The three steps, with the visitor's own keys and webhook in them once they're signed in. */
export function Developers({ apiUrl }: { apiUrl: string }) {
  const business = useBusiness()
  return (
    <ol className="dev-steps">
      <Step
        title="Get a key"
        text="Your server uses it to create payments. It can’t move your money, but keep it off web pages and out of apps people download."
      >
        {business ? <Keys /> : <SignIn loading={business === undefined} />}
      </Step>
      <Step
        title="Add the button"
        text="Checkout opens in a window over your page and closes once they’ve paid. It wears the look you give it, with a small “Powered by Swipe” at the bottom. Where a browser allows no window, the page goes to checkout and comes back."
      >
        <Code apiUrl={apiUrl} />
      </Step>
      <Step
        title="Know when you’re paid"
        text="Swipe calls your server when a payment lands, and keeps trying until it answers. Mark the order paid then: what the page hears is only a hint to look."
      >
        <Snippet name="On your server" code={HOOK} />
        {business ? <Webhook business={business} /> : null}
      </Step>
    </ol>
  )
}

function Step({
  title,
  text,
  children,
}: {
  title: string
  text: string
  children: React.ReactNode
}) {
  return (
    <li className="dev-step">
      <div className="dev-say">
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      <div className="dev-do">{children}</div>
    </li>
  )
}

/** Holds the same room while it finds out who's here, so the steps below stay put. */
function SignIn({ loading }: { loading: boolean }) {
  return (
    <section className="panel dev-signin" aria-busy={loading || undefined}>
      {loading ? null : (
        <>
          <p>
            Keys belong to a Swipe account, which is where the money lands. Making one takes a
            minute.
          </p>
          <Link href="/start?for=developers" className="btn btn-primary">
            Make an account or sign in
          </Link>
        </>
      )}
    </section>
  )
}

function Keys() {
  const id = useId()
  const [keys, setKeys] = useState<AppKey[] | null>(null)
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<(AppKey & { secret: string }) | null>(null)
  const [ending, setEnding] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setKeys((await api<{ data: AppKey[] }>('/v1/business/app_keys')).data)
    } catch (err) {
      setError(said(err))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  async function run(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await work()
      await load()
    } catch (err) {
      setError(said(err))
    } finally {
      setBusy(false)
    }
  }
  const make = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    void run(async () => {
      setFresh(await api('/v1/business/app_keys', { method: 'POST', json: { name: name.trim() } }))
      setName('')
    })
  }
  const end = (key: AppKey) =>
    void run(async () => {
      await api(`/v1/business/app_keys/${key.id}`, { method: 'DELETE' })
      setEnding(null)
      if (fresh?.id === key.id) setFresh(null)
    })

  return (
    <section className="panel" aria-label="Your keys">
      {fresh ? (
        <div className="dev-fresh" role="status">
          <strong>Copy it now. It’s shown once.</strong>
          <CopyValue label={`Secret key for ${fresh.name}`} value={fresh.secret} />
        </div>
      ) : null}
      {keys?.length ? (
        <ul className="rows">
          {keys.map((k) => (
            <li key={k.id} className="row-item">
              <div className="row dev-key">
                <span className="row-icon">
                  <Icon name="key" size={18} />
                </span>
                <span className="row-text">
                  <span className="row-title">{k.name}</span>
                  <span className="row-sub">
                    Ends in <span className="mono">{k.hint}</span> ·{' '}
                    {k.used_at ? `used ${ago(k.used_at)}` : 'not used yet'}
                  </span>
                </span>
                {ending === k.id ? (
                  <span className="dev-sure">
                    <button
                      type="button"
                      className="btn btn-primary btn-small"
                      disabled={busy}
                      onClick={() => end(k)}
                    >
                      End it
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => setEnding(null)}
                    >
                      Keep it
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    aria-label={`End the key ${k.name}`}
                    onClick={() => setEnding(k.id)}
                  >
                    End
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="dev-line" onSubmit={make}>
        <div className="field">
          <label htmlFor={id}>What will use it?</label>
          <input
            id={id}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My website"
            maxLength={60}
            autoComplete="off"
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
          Make a key
        </button>
      </form>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}

function Webhook({ business }: { business: Business }) {
  const id = useId()
  const [saved, setSaved] = useState(business.webhook_url ?? '')
  const [url, setUrl] = useState(saved)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const b = await api<Business>('/v1/business', {
        method: 'PATCH',
        json: { webhook_url: url.trim() || null },
      })
      setSaved(b.webhook_url ?? '')
      setUrl(b.webhook_url ?? '')
    } catch (err) {
      setError(
        err instanceof SwipeApiError && err.status === 400
          ? 'That isn’t a full address. It starts with https://'
          : said(err),
      )
    } finally {
      setBusy(false)
    }
  }

  const show = () =>
    api<{ webhook_secret: string }>('/v1/business/webhook_secret').then(
      (r) => setSecret(r.webhook_secret),
      (err) => setError(said(err)),
    )

  return (
    <section className="panel" aria-label="Your webhook">
      <form className="dev-line" onSubmit={save}>
        <div className="field">
          <label htmlFor={id}>Webhook address</label>
          <input
            id={id}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://yoursite.com/webhooks/swipe"
            autoComplete="off"
            autoCapitalize="none"
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || url.trim() === saved}>
          {busy ? 'Saving…' : saved && url.trim() === saved ? 'Saved' : 'Save'}
        </button>
      </form>
      {secret ? (
        <CopyValue label="Signing secret" value={secret} />
      ) : (
        <button type="button" className="btn btn-quiet btn-small dev-go" onClick={show}>
          Show the signing secret
        </button>
      )}
      <p className="hint">
        Every call is signed with it, so your server can tell it’s really Swipe.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}

function Code({ apiUrl }: { apiUrl: string }) {
  const [site, setSite] = useState(apiUrl)
  // The page's own address is where swipe.js is served, which on a laptop isn't the API's.
  useEffect(() => setSite(window.location.origin), [])
  const page = `<script src="${site}/swipe.js" async></script>

<button id="pay">Pay $12.50</button>

<script>
  document.getElementById('pay').onclick = async () => {
    const { status } = await Swipe.open(async () => {
      const res = await fetch('/checkout', { method: 'POST' })
      return (await res.json()).checkout_url
    })
    if (status === 'paid') location.href = '/thanks'
  }
</script>`
  const server = `// POST /checkout, on your server. The price is yours, never the page's.
const res = await fetch('${apiUrl}/v1/payment_intents', {
  method: 'POST',
  headers: {
    authorization: 'Bearer ' + process.env.SWIPE_API_KEY,
    'content-type': 'application/json',
    'idempotency-key': order.id, // a retry never charges twice
  },
  body: JSON.stringify({
    amount: '12.50',
    description: 'Two meat pies',
    success_url: 'https://yoursite.com/thanks',
    metadata: { order: order.id },
    appearance: { color: '#1d4ed8', theme: 'light', radius: 12 }, // your look, not ours
  }),
})
const { checkout_url } = await res.json()`
  return (
    <>
      <Snippet name="On your page" code={page} />
      <Snippet name="On your server" code={server} />
    </>
  )
}

const HOOK = `import { createHmac, timingSafeEqual } from 'node:crypto'

// POST /webhooks/swipe. The signature covers the exact bytes, so read the body as text.
const body = await request.text()
const [, t, v1] = request.headers.get('Swipe-Signature').match(/^t=(\\d+),v1=([0-9a-f]{64})/)
const ours = createHmac('sha256', process.env.SWIPE_WEBHOOK_SECRET)
  .update(t + '.' + body)
  .digest()
const fresh = Math.abs(Date.now() / 1000 - t) < 300
if (!fresh || !timingSafeEqual(ours, Buffer.from(v1, 'hex'))) throw new Error('Not from Swipe')

const event = JSON.parse(body)
if (event.type === 'payment_intent.paid') {
  await markPaid(event.data.metadata.order)
}`

/** Code to paste, with one press to copy it. */
function Snippet({ name, code }: { name: string; code: string }) {
  const [done, setDone] = useState(false)
  return (
    <figure className="dev-code">
      <figcaption>
        {name}
        <button
          type="button"
          aria-label={`Copy the code: ${name.toLowerCase()}`}
          onClick={async () => {
            await navigator.clipboard.writeText(code)
            setDone(true)
            setTimeout(() => setDone(false), 1600)
          }}
        >
          <Icon name={done ? 'check' : 'copy'} size={16} />
          <span aria-live="polite">{done ? 'Copied' : 'Copy'}</span>
        </button>
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls, so the keyboard needs to reach it */}
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </figure>
  )
}
