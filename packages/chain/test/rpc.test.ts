import { describe, expect, it } from 'vitest'
import { retryReads } from '../src/rpc.js'

const good = { data: { result: { sequence: 7 } } }
const read = { method: 'getLatestLedger' }

/** A `post` that gives these answers in turn, and counts how often it was asked. */
function scripted(...answers: unknown[]) {
  let asked = 0
  const waits: number[] = []
  const post = retryReads(
    async () => {
      const a = answers[Math.min(asked++, answers.length - 1)]
      if (a instanceof Error) throw a
      return a as { data: unknown }
    },
    async (ms) => {
      waits.push(ms)
    },
  )
  return { post, waits, asked: () => asked }
}
const http = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status } })

describe('reads from a shared RPC', () => {
  it('asks again after an empty body, a full queue, a 429 and a dropped connection', async () => {
    const s = scripted(
      { data: null },
      { data: '' },
      { data: { error: { code: -32004, message: 'preflight queue full' } } },
      http(429),
      new Error('socket hang up'),
      good,
    )
    expect(await s.post('u', read)).toBe(good)
    expect(s.waits).toEqual([500, 1000, 2000, 4000, 8000])
  })

  it('gives up after six tries, and says what went wrong', async () => {
    const s = scripted({ data: null })
    await expect(s.post('u', read)).rejects.toThrow(/empty answer/)
    expect(s.asked()).toBe(6)
  })

  it('passes real refusals through at once', async () => {
    const refused = { data: { error: { code: -32602, message: 'invalid params' } } }
    const s = scripted(refused)
    expect(await s.post('u', read)).toBe(refused)
    const bad = scripted(http(400))
    await expect(bad.post('u', read)).rejects.toThrow('HTTP 400')
    expect([s.asked(), bad.asked()]).toEqual([1, 1])
  })

  it('never sends a transaction twice', async () => {
    const s = scripted(http(503), good)
    await expect(s.post('u', { method: 'sendTransaction' })).rejects.toThrow('HTTP 503')
    expect(s.asked()).toBe(1)
  })
})
