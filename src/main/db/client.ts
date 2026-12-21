import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'

export type Db = BetterSQLite3Database<typeof schema>

export interface DbHandle {
  db: Db
  close: () => void
}

/**
 * Membuka (atau membuat) file SQLite dan menjalankan semua migrasi yang belum diterapkan.
 * @param file path file database, atau ':memory:' untuk test.
 * @param migrationsFolder folder hasil `npm run db:generate` (folder `drizzle/`).
 */
export function openDatabase(file: string, migrationsFolder: string): DbHandle {
  const sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder })
  return { db, close: () => sqlite.close() }
}
