import 'server-only'

/** Where the Swipe API runs, as the web server sees it. */
export const API_URL = process.env.API_URL ?? 'http://localhost:8787'

/** The cookie holding the business's secret API key. httpOnly: page scripts never see it. */
export const SESSION_COOKIE = 'swipe_key'

export const sessionCookie = (value: string, secure: boolean) => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  sameSite: 'lax' as const,
  secure,
  path: '/',
  maxAge: 60 * 60 * 24 * 30,
})
