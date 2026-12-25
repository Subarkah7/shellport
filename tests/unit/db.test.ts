import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import type { DbHandle } from '../../src/main/db/client'
import { getSetting, setSetting } from '../../src/main/db/settings'
import { memoryDb } from '../helpers/db'

describe('database', () => {
  let h: DbHandle | undefined
  afterEach(() => h?.close())

  it('creates every table from PLAN.md via migrations', () => {
    h = memoryDb()
    const rows = h.db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'table'`
    )
    const tables = rows
      .map((r) => r.name)
      .filter((n) => !n.startsWith('__') && !n.startsWith('sqlite_'))
    expect(tables.sort()).toEqual(
      [
        'groups',
        'hosts',
        'known_hosts',
        'port_forwards',
        'settings',
        'snippets',
        'ssh_keys',
        'vault_meta',
        // Sync (M11, docs/SYNC-PLAN.md)
        'sync_applying',
        'sync_changes',
        'sync_conflicts',
        'sync_records',
        'sync_state'
      ].sort()
    )
  })

  it('stores and overwrites settings as JSON', () => {
    h = memoryDb()
    expect(getSetting(h.db, 'vault.autoLockMinutes', 15)).toBe(15)
    setSetting(h.db, 'vault.autoLockMinutes', 5)
    setSetting(h.db, 'vault.autoLockMinutes', 30)
    expect(getSetting(h.db, 'vault.autoLockMinutes', 15)).toBe(30)
  })
})
