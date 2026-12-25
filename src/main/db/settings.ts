import { eq } from 'drizzle-orm'
import type { Db } from './client'
import { settings } from './schema'

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const row = db.select().from(settings).where(eq(settings.key, key)).get()
  return row ? (row.value as T) : fallback
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run()
}

export const SettingKeys = {
  autoLockMinutes: 'vault.autoLockMinutes',
  terminal: 'terminal',
  updateAutoCheck: 'update.autoCheck',
  /** Status akun sync (M13): server, email, deviceId, refresh token terenkripsi vault. */
  account: 'account'
} as const
