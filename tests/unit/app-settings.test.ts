import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readAppSettings, updateAppSettings } from '../../src/main/db/app-settings'
import type { DbHandle } from '../../src/main/db/client'
import { setSetting, SettingKeys } from '../../src/main/db/settings'
import { DEFAULT_SETTINGS, TERMINAL_THEMES, UpdateSettingsSchema } from '../../src/shared/settings'
import { memoryDb } from '../helpers/db'

describe('app settings', () => {
  let h: DbHandle
  beforeEach(() => (h = memoryDb()))
  afterEach(() => h.close())

  it('returns defaults on a fresh database', () => {
    expect(readAppSettings(h.db)).toEqual(DEFAULT_SETTINGS)
  })

  it('merges partial terminal updates and persists them', () => {
    updateAppSettings(h.db, { terminal: { theme: 'dracula', fontSize: 16 } })
    const s = updateAppSettings(h.db, { terminal: { cursorStyle: 'bar' }, autoLockMinutes: 5 })
    expect(s.terminal).toMatchObject({ theme: 'dracula', fontSize: 16, cursorStyle: 'bar' })
    expect(s.autoLockMinutes).toBe(5)
    expect(readAppSettings(h.db)).toEqual(s)
  })

  it('falls back per field when stored values are corrupt', () => {
    setSetting(h.db, SettingKeys.terminal, { theme: 'neon-pink', fontSize: 14, cursorStyle: 42 })
    const s = readAppSettings(h.db)
    expect(s.terminal.theme).toBe(DEFAULT_SETTINGS.terminal.theme)
    expect(s.terminal.fontSize).toBe(14)
    expect(s.terminal.cursorStyle).toBe(DEFAULT_SETTINGS.terminal.cursorStyle)
  })

  it('validates update payloads', () => {
    expect(UpdateSettingsSchema.safeParse({ terminal: { fontSize: 4 } }).success).toBe(false)
    expect(UpdateSettingsSchema.safeParse({ terminal: { theme: 'x' } }).success).toBe(false)
    expect(UpdateSettingsSchema.safeParse({ autoLockMinutes: -1 }).success).toBe(false)
    expect(UpdateSettingsSchema.safeParse({ terminal: { theme: 'nord' } }).success).toBe(true)
  })

  it('offers at least 4 themes including light and dark', () => {
    expect(TERMINAL_THEMES.length).toBeGreaterThanOrEqual(4)
    expect(TERMINAL_THEMES.some((t) => t.includes('light'))).toBe(true)
    expect(TERMINAL_THEMES.some((t) => t.includes('dark'))).toBe(true)
  })
})
