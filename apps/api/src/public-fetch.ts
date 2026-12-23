import { type LookupAddress, lookup } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

/*
 * Webhook URLs are typed in by strangers, and Swipe's server calls them. On a public server that
 * must not reach the machine itself, its private network or the host's metadata service. The
 * check runs on the address actually connected to, so a name that resolves to a public address
 * first and a private one later gains nothing. Redirects are not followed.
 */

const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, bits, 'ipv4')
// Only 2000::/3 is public IPv6. Inside it, 6to4 and NAT64-style ranges can wrap private IPv4.
const publicV6 = new BlockList()
publicV6.addSubnet('2000::', 3, 'ipv6')
blocked.addSubnet('2001::', 32, 'ipv6')
blocked.addSubnet('2002::', 16, 'ipv6')

/** Whether an IP address is one on the open internet. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !blocked.check(ip, 'ipv4')
  if (kind === 6) return publicV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6')
  return false
}

const refuse = (host: string) =>
  new Error(`${host} is not a public address, so Swipe does not call it`)

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
    if (err) return callback(err, '', 0)
    const ok = addresses.filter((a) => isPublicAddress(a.address))
    const [first] = ok
    if (!first) return callback(refuse(hostname), '', 0)
    if (options.all) callback(null, ok)
    else callback(null, first.address, first.family)
  })
}

/** POST a body to a stranger's URL, on the open internet only. Resolves with the HTTP status. */
export const postToPublicUrl: PostWebhook = (url, { headers, body, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:')
      return reject(new Error('only http and https URLs are called'))
    const host = u.hostname.replace(/^\[|\]$/g, '')
    // A literal address skips the lookup, so it is checked here.
    if (isIP(host) && !isPublicAddress(host)) return reject(refuse(host))
    const send = u.protocol === 'https:' ? httpsRequest : httpRequest
    const req = send(
      u,
      {
        method: 'POST',
        headers: { ...headers, 'content-length': Buffer.byteLength(body) },
        lookup: publicLookup,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        // Only the status matters; the body is a stranger's and is never read.
        resolve(res.statusCode ?? 0)
        res.destroy()
      },
    )
    req.on('error', reject)
    req.end(body)
  })

export type PostWebhook = (
  url: string,
  opts: { headers: Record<string, string>; body: string; timeoutMs: number },
) => Promise<number>

/** For a laptop, where a shop's webhook receiver is on localhost too. */
export const postToAnyUrl: PostWebhook = async (url, { headers, body, timeoutMs }) => {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return res.status
}
