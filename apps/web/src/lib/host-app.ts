import type { CheckoutView } from './api'
import { boxLook } from './brand'

/*
 * When a business's app opens Swipe with public/swipe.js, checkout runs in a small window of its
 * own beside that app. This is the checkout's side of that conversation.
 */

/** What swipe.js names the window it opens. */
const WINDOW_NAME = 'swipe-checkout'

export type HostApp = Window

/** The app's window, if swipe.js opened this one and the app is still there. */
export function hostApp(): HostApp | null {
  const app = window.opener as Window | null
  return app && window.name === WINDOW_NAME && !app.closed ? app : null
}

/**
 * Tell the app how the payment stands. It goes to whichever site opened the window: it says
 * nothing that site can't look up, and nothing it should trust. An app marks an order paid from
 * Swipe's signed webhook, or by asking the API; this only tells its page when to look.
 */
export function tellHost(view: CheckoutView) {
  hostApp()?.postMessage(
    {
      type: view.status === 'paid' ? 'swipe:paid' : 'swipe:open',
      payment_intent: view.id,
      success_url: view.success_url,
      // So the box over the app's page matches the checkout beside it.
      look: view.appearance ? boxLook(view.appearance) : null,
    },
    '*',
  )
}
