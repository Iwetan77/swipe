import { Keypair } from '@stellar/stellar-sdk'
import { contracts, type KeyRule, type SpendKeyState } from '@swipe/chain'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { ChainPort } from '../src/chain-port.js'
import { approvalMessage } from '../src/routes/keys.js'
import { ACCOUNT, fakeChain, testDeps } from './helpers.js'

const NOW = Date.UTC(2027, 0, 15, 10, 0)
const DOLLAR = 10_000_000n
const SUPPLIER = Keypair.random().publicKey()

/** A tiny on-chain world: rules and policy state the fake chain reads back. */
function world() {
  const rules = new Map<number, KeyRule>()
  const states = new Map<number, SpendKeyState>()
  const chain: Partial<ChainPort> = {
    readKeyRule: async (_a, id) => rules.get(id) ?? null,
    readSpendKey: async (_a, id) => states.get(id) ?? null,
  }
  return { rules, states, chain }
}

async function setup(overrides: Partial<ChainPort> = {}) {
  const { chain, calls } = fakeChain(overrides)
  const published: { type: string }[] = []
  const deps = {
    ...testDeps(chain, () => NOW),
    publish: (_b: string, e: { type: string }) => published.push(e),
  }
  const app = createApp(deps)
  const reg = await app.request('/v1/businesses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada Bakery', account: ACCOUNT }),
  })
  const biz = (await reg.json()) as { api_key: string }
  const auth = { authorization: `Bearer ${biz.api_key}`, 'content-type': 'application/json' }
  const call = (path: string, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { ...auth, ...(init.headers as object) } })
  const post = (path: string, body: unknown) =>
    call(path, { method: 'POST', body: JSON.stringify(body) })
  const open = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { calls, call, post, open, published }
}

type KeyCreated = {
  id: string
  public_key: string
  secret: string
  status: string
  install: { token: string; spend_policy: string; valid_until_ledger: number | null }
}

const staffKey = {
  name: 'Tunde at the till',
  kind: 'staff',
  limit: '20',
  period: 'day',
  max_payment: '50',
  approval_over: '10',
  payees: [SUPPLIER],
}

/** Put the key on the fake chain the way the owner's passkey would. */
function install(w: ReturnType<typeof world>, key: KeyCreated, ruleId = 3) {
  w.rules.set(ruleId, {
    keys: [key.public_key],
    contract: contracts.usdc,
    hasSpendPolicy: true,
    validUntil: key.install.valid_until_ledger,
  })
  w.states.set(ruleId, {
    rules: {
      limit: 20n * DOLLAR,
      periodLedgers: 17_280,
      maxPayment: 50n * DOLLAR,
      approvalOver: 10n * DOLLAR,
      payees: [SUPPLIER],
    },
    frozen: false,
    windowStart: 900,
    spent: 6n * DOLLAR,
    approvals: [],
  })
}

describe('spend keys', () => {
  it('creates a key, shows its secret once, and never stores it', async () => {
    const { post, call } = await setup()
    const res = await post('/v1/keys', staffKey)
    expect(res.status).toBe(201)
    const key = (await res.json()) as KeyCreated
    expect(Keypair.fromSecret(key.secret).publicKey()).toBe(key.public_key)
    expect(key.status).toBe('pending')
    expect(key.install).toMatchObject({
      token: contracts.usdc,
      spend_policy: contracts.spendPolicy,
    })
    const again = (await (await call(`/v1/keys/${key.id}`)).json()) as Record<string, unknown>
    expect(again.secret).toBeUndefined()
    expect(JSON.stringify(again)).not.toContain(key.secret)
  })

  it('turns an expiry date into a ledger on the chain', async () => {
    const { post } = await setup({ latestLedger: async () => 5_000 })
    const res = await post('/v1/keys', { ...staffKey, expires_at: NOW + 60 * 60_000 })
    const key = (await res.json()) as KeyCreated
    expect(key.install.valid_until_ledger).toBe(5_000 + 720) // an hour of ~5s ledgers
  })

  it('refuses rules that could never work', async () => {
    const { post } = await setup()
    expect((await post('/v1/keys', { ...staffKey, limit: '0' })).status).toBe(400)
    const capBelow = await post('/v1/keys', { ...staffKey, max_payment: '5', approval_over: '10' })
    expect(capBelow.status).toBe(400)
    expect((await post('/v1/keys', { ...staffKey, payees: ['not an address'] })).status).toBe(400)
    expect((await post('/v1/keys', { ...staffKey, expires_at: NOW + 1000 })).status).toBe(400)
  })

  it('activates only when the chain holds the key with the same rules', async () => {
    const w = world()
    const { post } = await setup(w.chain)
    const key = (await (await post('/v1/keys', staffKey)).json()) as KeyCreated

    const missing = await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    expect(missing.status).toBe(422)

    install(w, key)
    const changed = w.states.get(3)
    if (changed) changed.rules.limit = 99n * DOLLAR
    const different = await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    expect(((await different.json()) as { error: { message: string } }).error.message).toMatch(
      /different rules/,
    )

    install(w, key)
    const ok = await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    expect(ok.status).toBe(200)
    const active = (await ok.json()) as { status: string; chain: { spent: string; left: string } }
    expect(active.status).toBe('active')
    expect(active.chain).toMatchObject({ spent: '6', left: '14' })
  })

  it("refuses to activate a rule signed by someone else's key", async () => {
    const w = world()
    const { post } = await setup(w.chain)
    const key = (await (await post('/v1/keys', staffKey)).json()) as KeyCreated
    install(w, { ...key, public_key: Keypair.random().publicKey() })
    const res = await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(
      /not signed by this key/,
    )
  })

  it('prepares owner actions for the passkey to sign', async () => {
    const w = world()
    const { post, calls } = await setup(w.chain)
    const key = (await (await post('/v1/keys', staffKey)).json()) as KeyCreated
    expect((await post(`/v1/keys/${key.id}/actions`, { action: 'freeze' })).status).toBe(409)
    install(w, key)
    await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    const res = await post(`/v1/keys/${key.id}/actions`, { action: 'freeze' })
    expect(await res.json()).toEqual({ func: 'AAAA', auth: [], latest_ledger: 100 })
    await post('/v1/keys/freeze_all', { frozen: true })
    const owner = calls.filter((c) => c.fn === 'prepareOwnerAction').map((c) => c.args[1])
    expect(owner).toEqual([{ fn: 'freeze', ruleId: 3 }, { fn: 'freeze_all' }])
  })

  it('lists keys with their live state and the account-wide freeze', async () => {
    const w = world()
    const { post, call } = await setup({ ...w.chain, allKeysFrozen: async () => true })
    const key = (await (await post('/v1/keys', staffKey)).json()) as KeyCreated
    install(w, key)
    await post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    const list = (await (await call('/v1/keys')).json()) as {
      all_frozen: boolean
      data: { name: string; chain: { frozen: boolean } }[]
    }
    expect(list.all_frozen).toBe(true)
    expect(list.data.map((k) => k.name)).toEqual(['Tunde at the till'])
  })
})

describe('approval requests', () => {
  async function activeKey() {
    const w = world()
    const s = await setup(w.chain)
    const key = (await (await s.post('/v1/keys', staffKey)).json()) as KeyCreated
    install(w, key)
    await s.post(`/v1/keys/${key.id}/activate`, { rule_id: 3 })
    return { ...s, w, key }
  }

  const ask = (key: KeyCreated, amount: string, signedAt = NOW) => {
    const body = { public_key: key.public_key, to: SUPPLIER, amount, signed_at: signedAt }
    const signature = Buffer.from(
      Keypair.fromSecret(key.secret).sign(Buffer.from(approvalMessage(body))),
    ).toString('base64')
    return { ...body, note: 'flour delivery', signature }
  }

  it('lets the key holder ask, signed with the key, and tells the owner live', async () => {
    const { open, call, key, published } = await activeKey()
    const res = await open('/v1/key_requests', ask(key, '15'))
    expect(res.status).toBe(201)
    const req = (await res.json()) as { id: string; status: string; amount: string }
    expect(req).toMatchObject({ status: 'pending', amount: '15' })
    expect(published.map((p) => p.type)).toContain('approval_request.created')
    const pending = (await (await call('/v1/approval_requests?status=pending')).json()) as {
      data: { id: string; key: { name: string } }[]
    }
    expect(pending.data[0]).toMatchObject({ id: req.id, key: { name: 'Tunde at the till' } })
  })

  it('refuses requests not signed by the key, or signed too long ago', async () => {
    const { open, key } = await activeKey()
    const forged = { ...ask(key, '15'), amount: '150' } // signature covers 15, not 150
    expect((await open('/v1/key_requests', forged)).status).toBe(401)
    const stale = ask(key, '15', NOW - 10 * 60_000)
    expect((await open('/v1/key_requests', stale)).status).toBe(400)
  })

  it('marks a request approved only once the chain holds the approval', async () => {
    const { open, post, w, key, calls } = await activeKey()
    const req = (await (await open('/v1/key_requests', ask(key, '15'))).json()) as { id: string }

    const prep = await post(`/v1/approval_requests/${req.id}/prepare`, {})
    expect(prep.status).toBe(200)
    const action = calls.filter((c) => c.fn === 'prepareOwnerAction').at(-1)?.args[1]
    expect(action).toMatchObject({ fn: 'approve', ruleId: 3, to: SUPPLIER, amount: 15n * DOLLAR })

    const hash = 'ab'.repeat(32)
    expect((await post(`/v1/approval_requests/${req.id}/confirm`, { hash })).status).toBe(422)
    w.states.get(3)?.approvals.push({ to: SUPPLIER, amount: 15n * DOLLAR, until: 20_000 })
    const ok = await post(`/v1/approval_requests/${req.id}/confirm`, { hash })
    expect(await ok.json()).toMatchObject({ status: 'approved', approve_tx: hash })
    expect((await post(`/v1/approval_requests/${req.id}/decline`, {})).status).toBe(409)
  })

  it('tells the key holder which account and rule the key pays from', async () => {
    const { call, key } = await activeKey()
    const info = (await (await call(`/v1/key_info/${key.public_key}`)).json()) as Record<
      string,
      unknown
    >
    expect(info).toMatchObject({
      account: ACCOUNT,
      rule_id: 3,
      asset: 'USDC',
      business: 'Ada Bakery',
    })
  })
})
