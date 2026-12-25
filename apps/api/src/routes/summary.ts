import { and, eq, gte, or } from 'drizzle-orm'
import { Hono } from 'hono'
import { requireBusiness } from '../auth.js'
import type { Deps, Env } from '../context.js'
import { paymentIntents } from '../db/index.js'
import { ApiError } from '../errors.js'

const DAY = 86_400_000
const DAYS = 14

/**
 * The business's day at a glance, in its own time zone: what came in today, hour by hour, the
 * last fourteen days, and how many charges are still open. Totals are base units as strings.
 */
export function summaryRoutes(deps: Deps) {
  const app = new Hono<Env>()
  app.use('/v1/summary', requireBusiness(deps))

  app.get('/v1/summary', async (c) => {
    const tz = c.req.query('tz') || 'UTC'
    let parts: Intl.DateTimeFormat
    try {
      parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
      })
    } catch {
      throw new ApiError(400, 'invalid_tz', 'tz must be an IANA time zone like "Africa/Lagos".')
    }
    const local = (ms: number) => {
      const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, x.value]))
      return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) }
    }

    const now = deps.now()
    const business = c.get('business')
    const since = now - (DAYS + 1) * DAY
    const rows = await deps.db
      .select({
        status: paymentIntents.status,
        amount: paymentIntents.amount,
        asset: paymentIntents.asset,
        createdAt: paymentIntents.createdAt,
        expiresAt: paymentIntents.expiresAt,
        paidAt: paymentIntents.paidAt,
      })
      .from(paymentIntents)
      .where(
        and(
          eq(paymentIntents.businessId, business.id),
          or(gte(paymentIntents.createdAt, since), gte(paymentIntents.paidAt, since)),
        ),
      )
    const allTime = await deps.db
      .select({ id: paymentIntents.id })
      .from(paymentIntents)
      .where(and(eq(paymentIntents.businessId, business.id), eq(paymentIntents.status, 'paid')))

    const today = local(now).date
    // The last fourteen calendar days in the business's zone, oldest first, ending today.
    const dates: string[] = []
    for (let i = DAYS - 1; i >= 0; i--) {
      const d = local(now - i * DAY).date
      if (!dates.includes(d)) dates.push(d)
    }
    if (dates.at(-1) !== today) dates.push(today)
    const daily = new Map(dates.map((d) => [d, { total: 0n, count: 0 }]))
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, total: 0n, count: 0 }))
    let lastPaid: number | null = null
    let open = 0

    for (const r of rows) {
      if (r.status === 'requires_payment' && r.expiresAt > now) open++
      if (r.status !== 'paid' || r.paidAt === null) continue
      const at = local(r.paidAt)
      // The totals are dollars. A euro payment counts as a payment, but not as a dollar.
      const usd = r.asset === 'USDC' ? BigInt(r.amount) : 0n
      const day = daily.get(at.date)
      if (day) {
        day.total += usd
        day.count++
      }
      if (at.date === today) {
        const h = hourly[at.hour]
        if (h) {
          h.total += usd
          h.count++
        }
      }
      if (lastPaid === null || r.paidAt > lastPaid) lastPaid = r.paidAt
    }

    const todayTotals = daily.get(today) ?? { total: 0n, count: 0 }
    return c.json({
      object: 'summary' as const,
      tz,
      today: { date: today, total_units: todayTotals.total.toString(), count: todayTotals.count },
      hourly: hourly.map((h) => ({
        hour: h.hour,
        total_units: h.total.toString(),
        count: h.count,
      })),
      daily: [...daily].map(([date, d]) => ({
        date,
        total_units: d.total.toString(),
        count: d.count,
      })),
      open_intents: open,
      all_time: { count: allTime.length },
      last_paid_at: lastPaid === null ? null : new Date(lastPaid).toISOString(),
    })
  })

  return app
}
