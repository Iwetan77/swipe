import { randomFillSync } from 'node:crypto'

/**
 * A UUID version 7 (RFC 9562): 48 bits of Unix milliseconds, then random bits, with the version
 * and variant set. Ids made later sort later, so new rows land at the end of an index, and the
 * 16 bytes carried in a payment's memo sort by when the payment was asked for.
 */
export function uuidv7(ms: number = Date.now()): string {
  const b = new Uint8Array(16)
  randomFillSync(b, 6)
  // Bytes 0-5: the timestamp, most significant byte first.
  let t = ms
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256
    t = Math.floor(t / 256)
  }
  b[6] = 0x70 | ((b[6] as number) & 0x0f) // version 7 in the high nibble
  b[8] = 0x80 | ((b[8] as number) & 0x3f) // RFC 9562 variant, binary 10
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}
