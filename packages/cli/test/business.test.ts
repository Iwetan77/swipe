import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Swipe } from '@swipe/sdk'
import { describe, expect, it } from 'vitest'
import { business, money, parseLine, table, UsageError } from '../src/business.js'

type Sent = { method: string; path: string; body: Record<string, unknown> | null; key: string }

/** The CLI against canned API answers: what it sends, and what it prints. */
async function run(cmd: string, args: string[], answers: Record<string, unknown>) {
  const sent: Sent[] = []
  const out: string[] = []
  const log: string[] = []
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    sent.push({
      method,
      path: u.pathname + u.search,
      body: init.body ? JSON.parse(String(init.body)) : null,
      key: (init.headers as Record<string, string>)['idempotency-key'] ?? '',
    })
    const answer = answers[`${method} ${u.pathname}`]
    return answer
      ? Response.json(answer)
      : Response.json({ error: { code: 'not_found', message: 'No such route.' } }, { status: 404 })
  }) as typeof fetch
  const swipe = new Swipe({ apiKey: 'sk_test', baseUrl: 'http://api.test', fetch: fetchImpl })
  const code = await business(swipe, cmd, args, {
    out: (l) => out.push(l),
    log: (l) => log.push(l),
    txUrl: (h) => `https://explorer.test/tx/${h}`,
  })
  return { code, sent, out, log: log.join('\n') }
}

const intent = {
  id: 'pi_1',
  status: 'requires_payment',
  amount: '4.5',
  asset: 'USDC',
  description: 'Coffee',
  pay_to: 'MPAYHERE',
  checkout_url: 'http://web.test/pay/pi_1',
  created_at: '2027-01-15T10:00:00.000Z',
  expires_at: '2099-01-15T10:30:00.000Z',
  paid_at: null,
  paid_tx: null,
}

describe('swipe charge', () => {
  it('prints only the link on stdout, and the QR and wallet address beside it', async () => {
    const r = await run('charge', ['$4.50', '--for', 'Coffee', '--id', 'order-7'], {
      'POST /v1/payment_intents': intent,
    })
    expect(r.code).toBe(0)
    expect(r.out).toEqual(['http://web.test/pay/pi_1'])
    expect(r.log).toContain('$4.50')
    expect(r.log).toContain('MPAYHERE')
    expect(r.sent[0]).toMatchObject({
      body: { amount: '4.50', description: 'Coffee' },
      key: 'order-7',
    })
  })

  it('--wait ends with PAID and the transaction', async () => {
    const r = await run('charge', ['4.50', '--wait'], {
      'POST /v1/payment_intents': intent,
      'GET /v1/payment_intents/pi_1': { ...intent, status: 'paid', paid_tx: 'abc' },
    })
    expect(r.code).toBe(0)
    expect(r.out.at(-1)).toBe('PAID $4.50  https://explorer.test/tx/abc')
  })

  it('--wait stops and fails when the charge is cancelled', async () => {
    const r = await run('charge', ['4.50', '--wait'], {
      'POST /v1/payment_intents': intent,
      'GET /v1/payment_intents/pi_1': { ...intent, status: 'canceled' },
    })
    expect(r.code).toBe(1)
    expect(r.out.at(-1)).toBe('Not paid: cancelled.')
  })

  it('--json prints nothing but JSON', async () => {
    const r = await run('charge', ['4.50', '--json'], { 'POST /v1/payment_intents': intent })
    expect(JSON.parse(r.out.join('\n'))).toMatchObject({ id: 'pi_1' })
    expect(r.log).toBe('')
  })

  it('says what is missing or wrong', async () => {
    await expect(run('charge', [], {})).rejects.toThrow(/How much/)
    await expect(run('charge', ['5', '--asset', 'NGN'], {})).rejects.toThrow(UsageError)
    await expect(run('charge', ['5', '--waait'], {})).rejects.toThrow(UsageError)
  })
})

describe('the other business commands', () => {
  it('bills someone from typed lines', async () => {
    const r = await run(
      'invoice',
      ['--to', 'Kola Foods', '--due', '2027-01-20', '--line', 'Bread, sliced, 6, 0.50'],
      {
        'POST /v1/invoices': {
          number: 'INV-0001',
          customer: { name: 'Kola Foods' },
          amount: '3',
          asset: 'USDC',
          due_date: '2027-01-20',
          checkout_url: 'http://web.test/pay/pi_2',
        },
      },
    )
    expect(r.out).toEqual(['http://web.test/pay/pi_2'])
    expect(r.sent[0]?.body).toMatchObject({
      customer: { name: 'Kola Foods' },
      lines: [{ description: 'Bread, sliced', quantity: 6, unit_amount: '0.50' }],
    })
  })

  it('drafts a payout and sends the owner to sign it', async () => {
    const file = join(tmpdir(), `swipe-cli-${process.pid}.csv`)
    writeFileSync(file, 'address,amount,note\nGAAA,1.5,Tunde\n')
    const r = await run('payout', [file], {
      'POST /v1/payouts': {
        amount: '1.5',
        asset: 'USDC',
        line_count: 1,
        lines: [{ label: 'Tunde', amount: '1.5', to: 'GAAA' }],
        dashboard_url: 'http://web.test/dashboard/payouts/po_1',
      },
    })
    expect(r.out).toEqual(['http://web.test/dashboard/payouts/po_1'])
    expect(r.log).toContain('Nothing has moved')
    await expect(run('payout', ['/no/such/file.csv'], {})).rejects.toThrow(/Can't read/)
  })

  it('shows what each key has left, from the chain', async () => {
    const key = {
      name: 'Tunde',
      kind: 'staff',
      status: 'active',
      asset: 'USDC',
      rules: { limit: '20', period: 'day' },
      chain: { frozen: false, left: '14' },
    }
    const r = await run('keys', [], {
      'GET /v1/keys': {
        all_frozen: false,
        data: [key, { ...key, name: 'Bot', chain: { frozen: true, left: '20' } }],
      },
    })
    expect(r.out).toEqual([
      'Tunde  staff  on      $14.00 left of $20.00 a day',
      'Bot    staff  frozen  $20.00 left of $20.00 a day',
    ])
  })
})

describe('formatting', () => {
  it('keeps exact amounts, pads to cents and groups thousands', () => {
    expect(money('1234567.5')).toBe('$1,234,567.50')
    expect(money('0.0000001')).toBe('$0.0000001')
    expect(money('3', 'EURC')).toBe('€3.00')
  })

  it('refuses a line it cannot read', () => {
    expect(() => parseLine('Bread')).toThrow(UsageError)
    expect(() => parseLine('Bread, 1.5, 2')).toThrow(UsageError)
    expect(() => parseLine('Bread, 2, free')).toThrow(UsageError)
  })

  it('lines columns up', () => {
    expect(
      table([
        ['a', 'bb'],
        ['ccc', 'd'],
      ]),
    ).toEqual(['a    bb', 'ccc  d'])
  })
})

describe('swipe link', () => {
  const link = {
    id: 'link_1',
    title: 'Logo design',
    amount: '350',
    asset: 'USDC',
    active: true,
    url: 'http://web.test/l/logo-design-k3v9xm',
    paid_count: 2,
    paid_amount: '700',
  }

  it('makes a link and prints only its address', async () => {
    const r = await run('link', ['Logo design', '--amount', '350', '--id', 'logo'], {
      'POST /v1/links': link,
    })
    expect(r.out).toEqual([link.url])
    expect(r.log).toContain('Logo design: $350.00 each')
    expect(r.sent[0]).toMatchObject({ body: { title: 'Logo design', amount: '350' }, key: 'logo' })
  })

  it('lists what each has brought in, and asks what a new one is for', async () => {
    const r = await run('links', [], { 'GET /v1/links': { data: [link] } })
    expect(r.out.join('\n')).toContain('2 paid, $700.00')
    await expect(run('link', [], {})).rejects.toThrow(UsageError)
  })
})
