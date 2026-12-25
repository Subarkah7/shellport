import { create } from 'zustand'
import type { UpdateActivity, UpdateState } from '@shared/update'
import { toastError } from '@renderer/lib/toast'

interface UpdateStore {
  state: UpdateState | null
  /** Aktivitas yang menahan restart; non-null = dialog konfirmasi terbuka. */
  blockers: UpdateActivity | null
  /** Versi yang banner-nya sudah ditutup pengguna (sampai app dibuka lagi). */
  dismissed: string | null
  load: () => Promise<void>
  subscribe: () => () => void
  check: () => Promise<void>
  setAutoCheck: (enabled: boolean) => Promise<void>
  install: (force: boolean) => Promise<void>
  cancelInstall: () => void
  dismiss: () => void
}

export const useUpdateStore = create<UpdateStore>()((set, get) => ({
  state: null,
  blockers: null,
  dismissed: null,
  load: async () => set({ state: await window.api.update.state() }),
  subscribe: () => window.api.update.onChanged((state) => set({ state })),
  check: async () => {
    try {
      set({ state: await window.api.update.check() })
    } catch (e) {
      toastError(e)
    }
  },
  setAutoCheck: async (enabled) => {
    try {
      set({ state: await window.api.update.setAutoCheck(enabled) })
    } catch (e) {
      toastError(e)
    }
  },
  install: async (force) => {
    try {
      const res = await window.api.update.install(force)
      set({ blockers: res.ok ? null : res.blockers })
    } catch (e) {
      set({ blockers: null })
      toastError(e)
    }
  },
  cancelInstall: () => set({ blockers: null }),
  dismiss: () => set({ dismissed: get().state?.latestVersion ?? null })
}))
