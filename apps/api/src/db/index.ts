import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import * as schema from './schema.js'

export * from './schema.js'

/**
 * SQLite through Node's built-in driver (no native build, nothing to install), wrapped in
 * Drizzle's proxy adapter. One file, created on first start.
 */
export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  sqlite.exec(readFileSync(new URL('./migrate.sql', import.meta.url), 'utf8'))
  addColumns(sqlite)

  const db = drizzle(
    async (sql, params, method) => {
      const stmt = sqlite.prepare(sql)
      const args = params as SQLInputValue[]
      if (method === 'run') {
        stmt.run(...args)
        return { rows: [] }
      }
      // Drizzle's proxy wants rows as arrays of column values, in select order.
      // setReturnArrays exists from Node 22.16; before that, object key order is select order.
      const arrays = typeof stmt.setReturnArrays === 'function'
      if (arrays) stmt.setReturnArrays(true)
      const asArray = (row: unknown) => (arrays ? row : Object.values(row as object))
      if (method === 'get') {
        const row = stmt.get(...args)
        return { rows: (row === undefined ? undefined : asArray(row)) as unknown[] }
      }
      return { rows: stmt.all(...args).map(asArray) }
    },
    { schema },
  )
  return Object.assign(db, { sqlite })
}

/** Columns added to a table after databases with it were already in use. */
const ADDED: [table: string, column: string, type: string][] = [
  ['payment_intents', 'success_url', 'TEXT'],
  ['payment_intents', 'cancel_url', 'TEXT'],
  ['payment_intents', 'metadata', 'TEXT'],
  ['payment_intents', 'appearance', 'TEXT'],
  ['payment_intents', 'settled_by', 'TEXT'],
  ['payment_intents', 'refunded', 'TEXT'],
  ['payment_intents', 'subscription_id', 'TEXT'],
  ['links', 'every', 'TEXT'],
  ['payouts', 'prepared_at', 'INTEGER'],
  ['withdrawals', 'signed', 'TEXT'],
]

function addColumns(sqlite: DatabaseSync) {
  for (const [table, column, type] of ADDED) {
    const has = sqlite.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`)
    if (!has.get(column)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
}

export type Db = ReturnType<typeof openDb>

/** True when a write failed on a UNIQUE constraint (Drizzle wraps the driver error in `cause`). */
export function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { message?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e)
    if (/UNIQUE constraint failed/.test(e.message ?? '')) return true
  return false
}
