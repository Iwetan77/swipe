'use client'

import { Icon } from '@swipe/ui'
import { useRef, useState } from 'react'

/** The samples as they work on this site: `api` is the Swipe API it runs on. */
const samples = (api: string) => {
  const local = api.includes('localhost')
  // The site itself serves swipe.js; on a laptop that isn't the API's address.
  const site = local ? 'http://localhost:3000' : api
  // `pnpm demo` runs a shop that sells to agents; the hosted site has none, so it names an example.
  const shop = local ? 'http://localhost:8790/prices' : 'https://shop.example/prices'
  return [
    {
      name: 'Take a payment',
      file: 'packages/sdk/src/client.ts',
      code: `import { Swipe } from '@swipe/sdk'

const swipe = new Swipe({
  apiKey: process.env.SWIPE_API_KEY,
  baseUrl: '${api}',
})

const payment = await swipe.paymentIntents.create(
  { amount: '12.50', description: 'Two meat pies' },
  { idempotencyKey: 'order-1042' },
)

// Show this as a QR code, or send it to the customer
payment.checkout_url`,
      after: 'Your webhook hears when it’s paid',
      back: `{
  "type": "payment_intent.paid",
  "data": {
    "amount": "12.50",
    "asset": "USDC",
    "status": "paid",
    "description": "Two meat pies"
  }
}`,
    },
    {
      name: 'Pay inside your app',
      file: 'examples/shop/index.html',
      code: `<script src="${site}/swipe.js" async></script>

<script>
  // Checkout opens over your page, and closes when they've paid
  pay.onclick = async () => {
    const { status } = await Swipe.open(async () => {
      const res = await fetch('/checkout', { method: 'POST' })
      return (await res.json()).checkout_url
    })
    if (status === 'paid') showThanks()
  }
</script>`,
      after: 'What your page gets back',
      back: `{
  "status": "paid",
  "payment_intent": "pi_…",
  "success_url": null
}

Your server hears it from
Swipe's signed webhook.`,
    },
    {
      name: 'Charge AI agents',
      file: 'packages/sdk/src/protect.ts',
      code: `// One line puts a price on a route. An agent that calls it
// gets a 402, pays $0.05 in USDC, and gets the answer.
app.use('/report', swipe.protect('GET /report', '$0.05'))

app.get('/report', (c) => c.json({ rice: '1.20', beans: '0.95' }))

// It takes x402 and MPP, and the money lands
// in the business's own account.`,
      after: 'An agent that hasn’t paid sees',
      back: `HTTP/1.1 402 Payment Required

PAYMENT-REQUIRED:
  x402, exact, USDC on Stellar

WWW-Authenticate: Payment
  method="stellar"
  intent="charge"`,
    },
    {
      name: 'Pay as an agent',
      file: 'packages/cli/src/pay.ts',
      code: `${local ? '' : `export SWIPE_API_URL=${api}\n\n`}# The key pays from the business account, inside its limits
SWIPE_KEY=S... pnpm swipe pay ${shop}

# Never pay more than ten cents, and use MPP
SWIPE_KEY=S... pnpm swipe pay ${shop} \\
  --max 0.10 --via mpp

# Whose account is this, and what may the key do?
SWIPE_KEY=S... pnpm swipe key`,
      after: 'Past its limit, the chain says no',
      back: `${shop}
costs $0.05 USDC (x402)

The chain refuses this payment:
over the limit for this period.`,
    },
    {
      name: 'Connect an MCP client',
      file: 'packages/mcp/src/index.ts',
      code: `{
  "mcpServers": {
    "swipe": {
      "command": "npx",
      "args": ["-y", "${site}/swipe.tgz", "mcp"],
      "env": {
        "SWIPE_KEY": "S...",
        "SWIPE_API_URL": "${api}"
      }
    }
  }
}`,
      after: 'The client gets two tools',
      back: `swipe_key
  what this key may spend,
  and what it has left

swipe_pay
  pays a Swipe link, an invoice
  or a paid URL, within limits`,
    },
  ] as const
}

const TOKEN =
  /((?<!:)\/\/[^\n]*|^#[^\n]*)|('[^'\n]*'|"[^"\n]*")|\b(import|from|const|new|await)\b|(\$0\.05|--\w+)/gm

/** Colours a short sample: comments, strings, keywords and flags. */
function paint(code: string) {
  const out: React.ReactNode[] = []
  let at = 0
  for (const m of code.matchAll(TOKEN)) {
    if (m.index > at) out.push(code.slice(at, m.index))
    const kind = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : 'f'
    out.push(
      <span key={m.index} data-t={kind}>
        {m[0]}
      </span>,
    )
    at = m.index + m[0].length
  }
  out.push(code.slice(at))
  return out
}

export function CodeTabs({ api }: { api: string }) {
  const SAMPLES = samples(api)
  const [on, setOn] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const sample = SAMPLES[on] ?? SAMPLES[0]

  function onKeyDown(e: React.KeyboardEvent) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (on + step + SAMPLES.length) % SAMPLES.length
    setOn(next)
    tabs.current[next]?.focus()
  }

  return (
    <div className="codes">
      <div className="codes-tabs" role="tablist" aria-label="Code samples" onKeyDown={onKeyDown}>
        {SAMPLES.map((s, i) => (
          <button
            key={s.name}
            type="button"
            role="tab"
            id={`code-tab-${i}`}
            aria-controls="code-panel"
            aria-selected={i === on}
            tabIndex={i === on ? 0 : -1}
            ref={(el) => {
              tabs.current[i] = el
            }}
            onClick={() => setOn(i)}
          >
            {s.name}
          </button>
        ))}
      </div>
      <div
        className="codes-sheet"
        id="code-panel"
        role="tabpanel"
        aria-labelledby={`code-tab-${on}`}
      >
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls, so the keyboard needs to reach it */}
        <pre tabIndex={0}>
          <code>{paint(sample.code)}</code>
        </pre>
        <div className="codes-back">
          <h3>{sample.after}</h3>
          <pre>
            <code>{sample.back}</code>
          </pre>
        </div>
      </div>
      <a
        className="textlink codes-file"
        href={`https://github.com/Iwetan77/swipe/blob/main/${sample.file}`}
        target="_blank"
        rel="noreferrer"
      >
        Read the code behind this: <span className="mono">{sample.file}</span>
        <Icon name="external" size={16} />
      </a>
    </div>
  )
}
