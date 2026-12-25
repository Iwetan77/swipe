/*
 * Swipe checkout inside your own site.
 *
 *   <script src="https://justswipe.vercel.app/swipe.js" async></script>
 *
 * With code, from a click:
 *
 *   const { status } = await Swipe.open(async () => {
 *     const res = await fetch('/orders', { method: 'POST' }) // your server creates the payment
 *     return (await res.json()).checkout_url
 *   })
 *   if (status === 'paid') showThanks()
 *
 * Without code: put `data-swipe` on a link to a payment link or a checkout page.
 *
 *   <a href="https://justswipe.vercel.app/l/logo-design-k3v9xm" data-swipe>Pay now</a>
 *
 * Checkout opens in a small window of its own, never in a frame: the customer sees Swipe's real
 * address when they use their fingerprint or face, and the account saved on their phone is there.
 * Where a window can't open, the page goes to checkout itself and comes back to `success_url`.
 *
 * "paid" here only tells your page when to look. Mark an order paid from the signed webhook, or
 * by asking the API from your server: anyone can run code in their own browser.
 */
;(() => {
  if (window.Swipe) return
  const HOME = new URL(document.currentScript.src).origin
  let current = null

  /** Only ever open Swipe itself. */
  function checkoutUrl(to) {
    const at = typeof to === 'string' ? to : to?.checkout_url || to?.url
    const url = new URL(at, HOME)
    if (url.origin !== HOME) throw new Error(`Swipe.open: ${url.origin} is not ${HOME}`)
    // Over someone else's site, checkout keeps Swipe's own ticket out of it.
    url.searchParams.set('from', 'app')
    return url
  }

  function openWindow() {
    const w = 460
    const h = Math.min(800, window.screen.availHeight - 40)
    const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2)
    const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2)
    const win = window.open(
      '',
      'swipe-checkout',
      `popup,width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)}`,
    )
    if (!win) return null
    try {
      // Shown while your server creates the payment.
      const d = win.document
      d.title = 'Swipe'
      d.body.style.cssText =
        'margin:0;display:grid;place-items:center;min-height:100vh;background:#fff;color:#1a1a1a;font:600 17px system-ui,sans-serif'
      d.body.textContent = 'Opening checkout\u2026'
    } catch {}
    return win
  }

  /**
   * Covers your page while checkout is open. In your page's own font and the `appearance` you gave the
   * payment, or plain black on white. In a shadow root, so neither side's styles leak.
   */
  function cover(onShow, onCancel) {
    const host = document.createElement('div')
    const root = host.attachShadow({ mode: 'open' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`
      dialog { box-sizing: border-box; width: min(340px, calc(100vw - 32px)); padding: 24px;
        border: 0; border-radius: calc(var(--round, 10px) * 1.6);
        background: var(--sheet, #fff); color: var(--words, #1a1a1a);
        box-shadow: 0 16px 48px rgb(0 0 0 / .28); font-size: 16px; font-weight: 500;
        line-height: 1.4; text-align: center; opacity: 0; transition: opacity .16s ease-out }
      dialog.ready { opacity: 1 }
      dialog:not(.ready) button { pointer-events: none }
      dialog::backdrop { background: rgb(22 18 14 / .55) }
      h2 { margin: 0 0 6px; font-size: 21px; line-height: 1.15; letter-spacing: -.02em }
      p { margin: 0 0 18px; opacity: .74 }
      button { box-sizing: border-box; width: 100%; min-height: 48px; border-radius: var(--round, 10px);
        font: inherit; font-weight: 650; cursor: pointer }
      button:focus-visible { outline: 3px solid var(--words, #1a1a1a); outline-offset: 2px }
      .show { border: 0; background: var(--act, #1a1a1a); color: var(--on-act, #fff) }
      .stop { margin-top: 6px; border: 0; background: none; color: inherit; opacity: .74 }
    `)
    root.adoptedStyleSheets = [sheet]
    const dialog = document.createElement('dialog')
    const add = (tag, text, className, onClick) => {
      const el = document.createElement(tag)
      el.textContent = text
      if (className) el.className = className
      if (onClick) {
        el.type = 'button'
        el.addEventListener('click', onClick)
      }
      dialog.append(el)
      return el
    }
    add('h2', 'Finish paying in the Swipe window').id = 'swipe-h'
    add('p', 'This page carries on by itself when you\u2019re done.')
    add('button', 'Show the window', 'show', onShow)
    add('button', 'Cancel', 'stop', onCancel)
    dialog.setAttribute('aria-labelledby', 'swipe-h')
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault()
      onCancel()
    })
    root.append(dialog)
    document.body.append(host)
    dialog.showModal()
    return {
      // The page dims at once; the box waits to be told its look, so it never changes colour.
      wear(look) {
        for (const [k, v] of Object.entries(look ?? {})) dialog.style.setProperty(`--${k}`, v)
        dialog.classList.add('ready')
      },
      uncover() {
        dialog.close()
        host.remove()
      },
    }
  }

  /**
   * Open checkout. Call it from a click, or the browser blocks the window. `to` is a checkout
   * address, a payment link, a payment from the API, or a function that returns one of them.
   * Resolves to { status: 'paid' | 'closed', payment_intent, success_url }.
   */
  function open(to) {
    if (current) {
      current.show()
      return current.done
    }
    // Before anything else: a browser only allows it while the click is being handled.
    const win = openWindow()
    let show = () => win?.focus()
    const done = (async () => {
      let url
      try {
        url = checkoutUrl(typeof to === 'function' ? await to() : to)
      } catch (err) {
        win?.close()
        throw err
      }
      if (!win) {
        window.location.assign(url)
        // The page is on its way to checkout; there is nothing to answer.
        return new Promise(() => {})
      }
      if (win.closed) return { status: 'closed', payment_intent: null, success_url: null }
      win.location.replace(url)
      return watch(win, url)
    })().finally(() => {
      current = null
    })
    current = { done, show: () => show() }
    return done

    function watch(win, url) {
      return new Promise((resolve) => {
        let id = /^\/pay\/([^/]+)/.exec(url.pathname)?.[1] ?? null
        let successUrl = null
        let paid = false
        const { wear, uncover } = cover(
          () => win.focus(),
          () => win.close(),
        )
        show = () => win.focus()
        // Checkout is slow or never loads: the buttons must still be there.
        const plain = setTimeout(wear, 4000)
        // A payment link has no look of its own to wait for.
        if (!id) wear()
        const hear = (e) => {
          if (e.origin !== HOME || e.source !== win) return
          if (e.data?.type !== 'swipe:open' && e.data?.type !== 'swipe:paid') return
          id = e.data.payment_intent
          wear(e.data.look)
          if (e.data.type !== 'swipe:paid') return
          paid = true
          successUrl = e.data.success_url
        }
        window.addEventListener('message', hear)
        const timer = setInterval(async () => {
          if (!win.closed) return
          clearInterval(timer)
          clearTimeout(plain)
          // Closed early: the payment may have gone through all the same, so ask.
          if (!paid && id) {
            const res = await fetch(`${HOME}/v1/checkout/${id}`).catch(() => null)
            const seen = res?.ok ? await res.json() : null
            paid = seen?.status === 'paid'
            successUrl = seen?.success_url ?? null
          }
          window.removeEventListener('message', hear)
          uncover()
          resolve({
            status: paid ? 'paid' : 'closed',
            payment_intent: id,
            success_url: paid ? successUrl : null,
          })
        }, 300)
      })
    }
  }

  // Plain links: <a data-swipe href="…">. Without this script they still lead to checkout.
  document.addEventListener('click', async (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[data-swipe]') : null
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return
    e.preventDefault()
    let result
    try {
      result = await open(a.href)
    } catch {
      // Not one of Swipe's own addresses: an ordinary link after all.
      window.location.assign(a.href)
      return
    }
    // Listen for `swipe:paid` or `swipe:closed` on the link, or anywhere above it.
    const go = a.dispatchEvent(
      new CustomEvent(`swipe:${result.status}`, {
        bubbles: true,
        cancelable: true,
        detail: result,
      }),
    )
    if (go && result.success_url) window.location.assign(result.success_url)
  })

  window.Swipe = { open }
})()
