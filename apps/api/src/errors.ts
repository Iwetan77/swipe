import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** An error the caller can act on, sent as { error: { code, message } }. */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export function onError(err: Error, c: Context) {
  if (err instanceof ApiError)
    return c.json({ error: { code: err.code, message: err.message } }, err.status)
  console.error(err)
  return c.json({ error: { code: 'internal', message: 'Something went wrong on our side.' } }, 500)
}
