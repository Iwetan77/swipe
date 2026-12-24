import { createHash, randomBytes } from 'node:crypto'
import { isMainnet } from '@swipe/chain'
import { uuidv7 } from '@swipe/util'

/** Prefixed, time-ordered ids: pi_..., biz_..., prod_..., evt_... */
export const newId = (prefix: string) => `${prefix}_${uuidv7().replaceAll('-', '')}`

/** A secret API key, shown once. Only its hash is stored. */
export const newApiKey = () =>
  `${isMainnet ? 'sk_live' : 'sk_test'}_${randomBytes(24).toString('base64url')}`
export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** A random 63-bit invoice id (fits u64, stays positive everywhere). */
export const newInvoiceId = () => randomBytes(8).readBigUInt64BE() & 0x7fff_ffff_ffff_ffffn

/** A someone-else-pays link id: 128 random bits, since the link alone opens the checkout. */
export const newPayLinkId = () => `pl_${randomBytes(16).toString('base64url')}`

/** The end of a payment link's address: "logo-design-k3v9x". Readable, and not guessable in order. */
export const newSlug = (title: string) => {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '')
  const tail = Array.from(randomBytes(6), (b) => 'abcdefghjkmnpqrstvwxyz23456789'[b % 30]).join('')
  return words ? `${words}-${tail}` : tail
}
