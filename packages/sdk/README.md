# Swipe SDK

Take payments, send invoices, pay people out and charge AI agents from your own server.

The packages aren't on npm yet, so work inside a clone:

```bash
git clone https://github.com/Iwetan77/swipe && cd swipe && pnpm install
```

Open a shop at [justswipe.vercel.app/start](https://justswipe.vercel.app/start). Its secret key
(`sk_...`) is what the SDK signs in with.

```ts
import { Swipe } from '@swipe/sdk'

const swipe = new Swipe({
  apiKey: process.env.SWIPE_API_KEY,
  baseUrl: 'https://justswipe.vercel.app',
})

const payment = await swipe.paymentIntents.create(
  { amount: '12.50', description: 'Two meat pies' },
  { idempotencyKey: 'order-1042' }, // the same key never charges twice
)
// Send the customer to payment.checkout_url
```

| You want to                                               | Read                                             |
| --------------------------------------------------------- | ------------------------------------------------ |
| Charge, invoice, pay out, manage keys                     | [src/client.ts](src/client.ts)                   |
| Check that a webhook really came from Swipe               | [src/webhooks.ts](src/webhooks.ts)               |
| Put a price on an API route, for agents (`swipe.protect`) | [src/protect.ts](src/protect.ts)                 |
| Handle money without rounding errors                      | [src/money.ts](src/money.ts)                     |
| See the HTTP API underneath                               | [apps/api/src/routes](../../apps/api/src/routes) |

The secret key takes payments but can't spend: only the owner's passkey, or a key with limits, moves
money out. Keep it on your server.
