import { describe, expect, it } from 'vitest'
import { retryReads } from '../src/rpc.js'

const good = '{"result":{"sequence":7}}'
const read = { method: 'POST', body: '{"method":"getLatestLedger"}' }

/** A `fetch` that gives these answers in turn, and counts how often it was asked. */
function scripted(...answers: (string | number | Error)[]) {
  let asked = 0
  const waits: number[] = []
  const get = retryReads(
    async () => {
      const a = answers[Math.min(asked++, answers.length - 1)]
      if (a instanceof Error) throw a
      return typeof a === 'number' ? new Response('', { status: a }) : new Response(a)
    },
    async (ms) => {
      waits.push(ms)
    },
  )
  return { get, waits, asked: () => asked }
}

describe('reads from a shared RPC', () => {
  it('asks again after an empty body, a full queue, a 429 and a dropped connection', async () => {
    const s = scripted(
      '',
      'null',
      '{"error":{"code":-32004,"message":"preflight queue full"}}',
      429,
      new Error('socket hang up'),
      good,
    )
    expect(await (await s.get('u', read)).text()).toBe(good)
    expect(s.waits).toEqual([500, 1000, 2000, 4000, 8000])
  })

  it('gives up after six tries, with the last answer', async () => {
    const s = scripted(503)
    expect((await s.get('u', read)).status).toBe(503)
    expect(s.asked()).toBe(6)
  })

  it('passes real refusals through at once', async () => {
    const refused = '{"error":{"code":-32602,"message":"invalid params"}}'
    const s = scripted(refused)
    expect(await (await s.get('u', read)).text()).toBe(refused)
    const bad = scripted(400)
    expect((await bad.get('u', read)).status).toBe(400)
    expect([s.asked(), bad.asked()]).toEqual([1, 1])
  })

  it('never sends a transaction twice', async () => {
    const s = scripted(503, good)
    const send = { method: 'POST', body: '{"method":"sendTransaction"}' }
    expect((await s.get('u', send)).status).toBe(503)
    expect(s.asked()).toBe(1)
  })

  it('asks again when no answer comes, or one stops halfway', async () => {
    const never = (signal?: AbortSignal | null) =>
      new Promise<never>((_, no) => {
        signal?.addEventListener('abort', () => no(signal.reason))
      })
    let asked = 0
    const get = retryReads(
      async (_, init) => {
        asked++
        if (asked === 1) return never(init?.signal)
        if (asked === 2)
          return { ok: true, status: 200, text: () => never(init?.signal) } as unknown as Response
        return new Response(good)
      },
      async () => {},
      () => 20,
    )
    expect(await (await get('u', read)).text()).toBe(good)
    expect(asked).toBe(3)
  })

  it('leaves a sent transaction to take as long as it takes', async () => {
    let given: AbortSignal | null | undefined
    const get = retryReads(
      async (_, init) => {
        given = init?.signal
        await new Promise((r) => setTimeout(r, 40))
        return new Response(good)
      },
      async () => {},
      () => 5,
    )
    const send = { method: 'POST', body: '{"method":"sendTransaction"}' }
    expect(await (await get('u', send)).text()).toBe(good)
    expect(given).toBeUndefined()
  })

  it('stops when whoever asked has given up', async () => {
    const s = scripted(new Error('aborted'))
    const signal = AbortSignal.abort()
    await expect(s.get('u', { ...read, signal })).rejects.toThrow('aborted')
    expect(s.asked()).toBe(1)
  })
})
