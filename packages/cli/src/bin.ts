#!/usr/bin/env node
/**
 * swipe: the command line. Two sets of commands, by whose key you hold.
 *
 *   SWIPE_API_KEY=sk_... swipe charge 4.50 --wait     (the business: charge, invoice, pay out)
 *   SWIPE_KEY=S... swipe pay https://justswipe.vercel.app/pay/pi_...
 *   SWIPE_KEY=S... swipe pay https://api.example.com/report [--max 0.50] [--via mpp] [--method POST --data '{}']
 *   SWIPE_KEY=S... swipe key
 *
 * SWIPE_API_KEY is the business's secret key: it takes payments but can't spend.
 * SWIPE_KEY is a staff, agent or card key's secret, made in the dashboard's Keys page. It spends
 * from the business's account inside the rules the owner set, which the chain enforces.
 * SWIPE_API_URL points at the Swipe API (default http://localhost:8787).
 */
import { txUrl } from '@swipe/chain'
import { Swipe, SwipeError } from '@swipe/sdk'
import { BUSINESS_HELP, business, isBusinessCommand, UsageError } from './business.js'
import { keyInfo, PayRefused, pay } from './pay.js'

const HELP = `Run a business (needs SWIPE_API_KEY)

${BUSINESS_HELP}

  Add --json to any of these for the API's own answer.

Spend as staff or an agent (needs SWIPE_KEY)

swipe pay <url> [--max <amount>] [--amount <amount>] [--name <who>] [--via x402|mpp] [--method <verb>] [--data <body>] [--header 'k: v']
swipe key

  pay   Pay a Swipe checkout, invoice or payment link, or fetch a URL that asks for payment (x402
        or MPP) and pay it, from your business account.
        Above your key's approval amount, the owner is asked first and the command waits.
        --amount is for a payment link that lets you choose; --name says who is paying.
        --via picks the protocol when the URL offers both; x402 by default.
  key   Show which business and account your key spends from.

Environment
  SWIPE_API_KEY   the business's secret key (sk_...)
  SWIPE_KEY       a staff, agent or card key's secret (S...)
  SWIPE_API_URL   the Swipe API (default http://localhost:8787)`

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

function via(v: string | undefined): 'x402' | 'mpp' | undefined {
  if (v === undefined || v === 'x402' || v === 'mpp') return v
  throw new PayRefused(`--via takes x402 or mpp, not "${v}".`)
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv
  const api = process.env.SWIPE_API_URL ?? 'http://localhost:8787'
  const secret = process.env.SWIPE_KEY
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(HELP)
    return 0
  }
  if (isBusinessCommand(cmd)) {
    const apiKey = process.env.SWIPE_API_KEY
    if (!apiKey) {
      console.error("Set SWIPE_API_KEY to your business's secret key (sk_...).")
      return 2
    }
    return business(new Swipe({ apiKey, baseUrl: api }), cmd, args, {
      out: (l) => console.log(l),
      log: (l) => console.error(l),
      txUrl,
      color: Boolean(process.stderr.isTTY),
    })
  }
  if (cmd !== 'pay' && cmd !== 'key') {
    console.error(`Unknown command: ${cmd}\n\n${HELP}`)
    return 2
  }
  if (!secret) {
    console.error('Set SWIPE_KEY to your key secret (S...). Make a key in the dashboard: Keys.')
    return 2
  }
  const log = (s: string) => console.error(s)
  if (cmd === 'key') {
    const k = await keyInfo(api, secret)
    console.log(`${k.name} (${k.kind} key) for ${k.business}`)
    console.log(`spends ${k.asset} from ${k.account}, rule ${k.rule_id}`)
    return 0
  }
  const url = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
  if (!url) {
    console.error(HELP)
    return 2
  }
  const headers: Record<string, string> = {}
  for (let i = 0; i < args.length; i++)
    if (args[i] === '--header') {
      const [k, ...v] = (args[i + 1] ?? '').split(':')
      if (k) headers[k.trim()] = v.join(':').trim()
    }
  const data = flag(args, '--data')
  if (data && !headers['content-type']) headers['content-type'] = 'application/json'
  const result = await pay({
    url,
    secret,
    api,
    method: flag(args, '--method') ?? (data ? 'POST' : 'GET'),
    body: data,
    headers,
    max: flag(args, '--max'),
    amount: flag(args, '--amount'),
    name: flag(args, '--name'),
    via: via(flag(args, '--via')),
    log,
  })
  if (result.paid?.tx) log(`Paid. ${txUrl(result.paid.tx)}`)
  if (result.status >= 400) log(`The endpoint answered ${result.status}.`)
  process.stdout.write(result.body.endsWith('\n') ? result.body : `${result.body}\n`)
  return result.status < 400 ? 0 : 1
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    const plain =
      err instanceof PayRefused || err instanceof SwipeError || err instanceof UsageError
    // fetch reports a server that isn't there as "fetch failed".
    const unreachable = err instanceof TypeError && /fetch failed/.test(err.message)
    console.error(
      plain ? err.message : unreachable ? 'Swipe is not answering. Check SWIPE_API_URL.' : err,
    )
    process.exit(err instanceof UsageError ? 2 : 1)
  },
)
