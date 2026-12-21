import { z } from 'zod'
import { IpcChannels } from '../../shared/channels'
import { UpdateSettingsSchema } from '../../shared/settings'
import { readAppSettings, updateAppSettings } from '../db/app-settings'
import type { Db } from '../db/client'
import type { Vault } from '../vault/vault'
import { handle } from './handle'

export function registerSettingsIpc(db: Db, vault: Vault): void {
  const opts = { guard: () => vault.isUnlocked() }
  handle(IpcChannels.settingsGet, z.undefined(), () => readAppSettings(db), opts)
  handle(
    IpcChannels.settingsUpdate,
    UpdateSettingsSchema,
    (patch) => updateAppSettings(db, patch),
    opts
  )
}
