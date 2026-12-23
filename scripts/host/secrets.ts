/**
 * `pnpm host:secrets`: makes the secrets a hosted Swipe needs and prints them once. They are new
 * and belong to the host alone; nothing is written to disk. The sponsor key needs no funding: on
 * testnet the server gets its XLM from Friendbot when it starts.
 */
import { randomBytes } from 'node:crypto'
import { Keypair } from '@stellar/stellar-sdk'

const sponsor = Keypair.random()
console.log(`
For the API (Render) and nowhere else:
  SWIPE_SPONSOR_SECRET=${sponsor.secret()}

For the API and the web app (Vercel), the same value in both:
  PROXY_SECRET=${randomBytes(32).toString('base64url')}

The sponsor's public address, to look it up: ${sponsor.publicKey()}
`)
