import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { clientIp } from '../src/client-ip.js'
import { isPublicAddress, postToAnyUrl, postToPublicUrl } from '../src/public-fetch.js'
import { fakeChain, testDeps } from './helpers.js'

describe('who is asking', () => {
  const ask = async (
    opts: { proxySecret: string; clientIpHeader: string },
    headers: Record<string, string>,
  ) => {
    const app = new Hono().get('/', (c) => c.text(clientIp(c, opts)))
    return (await app.request('/', { headers })).text()
  }
  const hosted = { proxySecret: 'shh', clientIpHeader: 'cf-connecting-ip' }

  it("believes Swipe's web server, but only with the secret", async () => {
    const ip = { 'x-swipe-client-ip': '9.9.9.9', 'cf-connecting-ip': '1.1.1.1' }
    expect(await ask(hosted, { ...ip, 'x-swipe-proxy': 'shh' })).toBe('9.9.9.9')
    expect(await ask(hosted, { ...ip, 'x-swipe-proxy': 'guess' })).toBe('1.1.1.1')
    expect(await ask(hosted, ip)).toBe('1.1.1.1')
  })

  it('never believes X-Forwarded-For on a public server', async () => {
    expect(await ask(hosted, { 'x-forwarded-for': '6.6.6.6' })).toBe('unknown')
    const noEdge = { proxySecret: 'shh', clientIpHeader: '' }
    expect(await ask(noEdge, { 'x-forwarded-for': '6.6.6.6' })).toBe('unknown')
  })

  it('uses it on a laptop', async () => {
    const laptop = { proxySecret: '', clientIpHeader: '' }
    expect(await ask(laptop, { 'x-forwarded-for': '6.6.6.6, 10.0.0.1' })).toBe('6.6.6.6')
    expect(await ask(laptop, {})).toBe('local')
  })
})

describe('webhooks on a public server', () => {
  it('knows the open internet from everything else', () => {
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111'])
      expect(isPublicAddress(ip), ip).toBe(true)
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::ffff:127.0.0.1',
      'fd00::1',
      'fe80::1',
      '2002:7f00:1::',
      'not an ip',
    ])
      expect(isPublicAddress(ip), ip).toBe(false)
  })

  it('never reaches this machine, by address or by name', async () => {
    let hits = 0
    const server = createServer((_req, res) => {
      hits++
      res.end('ok')
    })
    await new Promise<void>((r) => server.listen(0, r))
    const { port } = server.address() as AddressInfo
    const opts = { headers: {}, body: '{}', timeoutMs: 2000 }
    try {
      // 2130706433 is 127.0.0.1 written as one number.
      for (const host of ['127.0.0.1', 'localhost', '[::1]', '2130706433', '[::ffff:7f00:1]'])
        await expect(postToPublicUrl(`http://${host}:${port}/`, opts), host).rejects.toThrow(
          /not a public address/,
        )
      await expect(postToPublicUrl('file:///etc/passwd', opts)).rejects.toThrow(/only http/)
      expect(hits).toBe(0)
      expect(await postToAnyUrl(`http://localhost:${port}/`, opts)).toBe(200)
    } finally {
      server.close()
    }
  })
})

describe('the server itself', () => {
  it('says what the running process adds to its health', async () => {
    const deps = { ...testDeps(fakeChain().chain), health: () => ({ watching: true }) }
    const res = await createApp(deps).request('/health')
    expect(await res.json()).toEqual({ ok: true, service: 'swipe-api', watching: true })
  })

  it('refuses a body far larger than anything Swipe takes', async () => {
    const app = createApp(testDeps(fakeChain().chain))
    const res = await app.request('/v1/businesses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(300 * 1024) },
      body: 'x'.repeat(300 * 1024),
    })
    expect(res.status).toBe(413)
  })
})
