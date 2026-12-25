import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import * as schema from './schema'

export type Db = NodePgDatabase<typeof schema>

export interface DbHandle {
  db: Db
  close: () => Promise<void>
}

export async function openDb(url: string, migrationsFolder: string): Promise<DbHandle> {
  const pool = new pg.Pool({ connectionString: url, max: 10 })
  const db = drizzle(pool, { schema })
  await migrate(db, { migrationsFolder })
  return { db, close: () => pool.end() }
}
