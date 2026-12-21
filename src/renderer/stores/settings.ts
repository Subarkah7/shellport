import { create } from 'zustand'
import { DEFAULT_SETTINGS, type AppSettings, type UpdateSettingsInput } from '@shared/settings'

interface SettingsState {
  settings: AppSettings
  loaded: boolean
  load: () => Promise<void>
  update: (patch: UpdateSettingsInput) => Promise<void>
}

export const useSettingsStore = create<SettingsState>()((set) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  load: async () => set({ settings: await window.api.settings.get(), loaded: true }),
  update: async (patch) => {
    // Optimistis agar slider/preview terasa instan, lalu pakai hasil dari main.
    set((s) => ({
      settings: {
        terminal: { ...s.settings.terminal, ...patch.terminal },
        autoLockMinutes: patch.autoLockMinutes ?? s.settings.autoLockMinutes
      }
    }))
    set({ settings: await window.api.settings.update(patch) })
  }
}))
