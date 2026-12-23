import { isMainnet, topUpFromFriendbot } from '@swipe/chain'
import { config, sponsorKeypair } from './config.js'

const HOUR = 60 * 60_000

/**
 * What a server on the internet needs done for it, with nobody watching:
 *
 *   - on testnet, the sponsor's XLM is topped up before it runs out, so fees and test dollars
 *     keep flowing;
 *   - with KEEP_AWAKE_URL set, the server asks for its own /health now and then. A free host puts
 *     a server to sleep after a quiet quarter of an hour, and a sleeping watcher marks nothing
 *     paid until the next visitor wakes it.
 */
export function startUpkeep() {
  const timers: NodeJS.Timeout[] = []
  if (!isMainnet && config.sponsorSecret) {
    const topUp = () =>
      topUpFromFriendbot(sponsorKeypair()).then(
        (added) => added && console.log('upkeep: topped up the sponsor with test XLM'),
        (err: Error) => console.warn(`upkeep: could not top up the sponsor: ${err.message}`),
      )
    void topUp()
    timers.push(setInterval(topUp, HOUR))
  }
  if (config.keepAwakeUrl)
    timers.push(
      setInterval(
        () =>
          void fetch(`${config.keepAwakeUrl}/health`, {
            signal: AbortSignal.timeout(30_000),
          }).catch((err: Error) => console.warn(`upkeep: self-check failed: ${err.message}`)),
        10 * 60_000,
      ),
    )
  return { stop: () => timers.forEach(clearInterval) }
}
