import {
  AppSettingsSchema,
  DEFAULT_SETTINGS,
  type AppSettings,
  type UpdateSettingsInput
} from '../../shared/settings'
import type { Db } from './client'
import { getSetting, setSetting, SettingKeys } from './settings'

/** Baca settings; nilai yang hilang/rusak diganti default (tahan terhadap versi lama). */
export function readAppSettings(db: Db): AppSettings {
  const merged = {
    terminal: {
      ...DEFAULT_SETTINGS.terminal,
      ...getSetting<Partial<AppSettings['terminal']>>(db, SettingKeys.terminal, {})
    },
    autoLockMinutes: getSetting(db, SettingKeys.autoLockMinutes, DEFAULT_SETTINGS.autoLockMinutes)
  }
  const parsed = AppSettingsSchema.safeParse(merged)
  if (parsed.success) return parsed.data
  // Field rusak: kembalikan per-field ke default.
  const terminal = { ...DEFAULT_SETTINGS.terminal }
  for (const [k, v] of Object.entries(merged.terminal)) {
    const field = AppSettingsSchema.shape.terminal.shape[k as keyof AppSettings['terminal']]
    if (field?.safeParse(v).success) Object.assign(terminal, { [k]: v })
  }
  const lock = AppSettingsSchema.shape.autoLockMinutes.safeParse(merged.autoLockMinutes)
  return { terminal, autoLockMinutes: lock.success ? lock.data : DEFAULT_SETTINGS.autoLockMinutes }
}

export function updateAppSettings(db: Db, patch: UpdateSettingsInput): AppSettings {
  const current = readAppSettings(db)
  if (patch.terminal)
    setSetting(db, SettingKeys.terminal, { ...current.terminal, ...patch.terminal })
  if (patch.autoLockMinutes !== undefined)
    setSetting(db, SettingKeys.autoLockMinutes, patch.autoLockMinutes)
  return readAppSettings(db)
}
