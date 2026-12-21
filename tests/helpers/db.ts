import { resolve } from 'path'
import { openDatabase, type DbHandle } from '../../src/main/db/client'
import type { Argon2Params } from '../../src/main/db/schema'

export const MIGRATIONS = resolve(__dirname, '../../drizzle')

/** DB in-memory dengan semua migrasi diterapkan. */
export function memoryDb(): DbHandle {
  return openDatabase(':memory:', MIGRATIONS)
}

/** Parameter Argon2 ringan agar test cepat; produksi memakai DEFAULT_ARGON2_PARAMS. */
export const FAST_ARGON2: Argon2Params = { memoryCost: 1024, timeCost: 1, parallelism: 1 }
