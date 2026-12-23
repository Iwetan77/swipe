import { timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { config } from './config.js'

/** Set by Swipe's own web server, which passes on the visitor's address with a shared secret. */
export const PROXY_SECRET_HEADER = 'x-swipe-proxy'
export const PROXY_IP_HEADER = 'x-swipe-client-ip'

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Who is asking, for rate limits. Anyone can type an X-Forwarded-For header, so on a public
 * server it is never believed. Two things are:
 *
 *   - the address Swipe's web server passes on, when it proves itself with PROXY_SECRET;
 *   - the header the host's edge sets itself, named by CLIENT_IP_HEADER.
 *
 * A caller neither can name shares one bucket with every other such caller. On a laptop, with
 * neither setting, X-Forwarded-For is used as it comes.
 */
export function clientIp(
  c: Context,
  opts: { proxySecret: string; clientIpHeader: string } = config,
): string {
  const proof = c.req.header(PROXY_SECRET_HEADER)
  if (opts.proxySecret && proof && same(proof, opts.proxySecret))
    return c.req.header(PROXY_IP_HEADER) || 'web'
  if (opts.clientIpHeader) return c.req.header(opts.clientIpHeader) || 'unknown'
  if (opts.proxySecret) return 'unknown'
  return c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
}
