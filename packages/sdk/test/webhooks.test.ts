import { describe, expect, it } from 'vitest'
import { signWebhook, verifyWebhook, WebhookSignatureError } from '../src/webhooks.js'

const secret = 'whsec_test'
const body = JSON.stringify({
  id: 'evt_1',
  type: 'payment_intent.paid',
  created: 1,
  data: { id: 'pi_1' },
})

describe('webhooks', () => {
  it('accepts a body signed with the secret', async () => {
    const header = await signWebhook(body, secret)
    const event = await verifyWebhook(body, header, secret)
    expect(event.type).toBe('payment_intent.paid')
  })

  it('rejects a changed body, a wrong secret and a missing header', async () => {
    const header = await signWebhook(body, secret)
    await expect(verifyWebhook(`${body} `, header, secret)).rejects.toThrow(WebhookSignatureError)
    await expect(verifyWebhook(body, header, 'whsec_other')).rejects.toThrow(/does not match/)
    await expect(verifyWebhook(body, undefined, secret)).rejects.toThrow(/missing/)
  })

  it('rejects an old signature (replay)', async () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600
    const header = await signWebhook(body, secret, tenMinutesAgo)
    await expect(verifyWebhook(body, header, secret)).rejects.toThrow(/too old/)
  })

  it('accepts any matching v1 during secret rotation', async () => {
    const t = Math.floor(Date.now() / 1000)
    const good = (await signWebhook(body, secret, t)).split(',')[1]
    const header = `t=${t},v1=${'0'.repeat(64)},${good}`
    await expect(verifyWebhook(body, header, secret)).resolves.toBeTruthy()
  })
})
