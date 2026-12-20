/**
 * One-time local setup: create .env from .env.example and, on testnet, create and fund the
 * deployer and sponsor keys with Friendbot. Keys that are already set are left alone. On mainnet
 * nothing is created: set funded secrets yourself.
 */
import './lib/load-env.js'
import { NETWORK, testnetKey } from './lib/env.js'

console.log(`setup: network ${NETWORK()}`)
for (const name of ['SWIPE_DEPLOYER_SECRET', 'SWIPE_SPONSOR_SECRET']) {
  const kp = await testnetKey(name)
  console.log(`setup: ${name} is ${kp.publicKey()}`)
}
console.log('setup: done. Start the API with `pnpm --filter @swipe/api dev`.')
