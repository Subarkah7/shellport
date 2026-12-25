import { create } from 'zustand'
import type { VaultInfo, VaultStatus } from '@shared/vault'

interface VaultState {
  /** null = belum diketahui (sedang memuat). */
  status: VaultStatus | null
  info: VaultInfo | null
  /** true selama onboarding: vault baru dibuat dan recovery key belum dikonfirmasi. */
  onboardingRecovery: boolean
  /** Pengingat "buat recovery key" sudah ditutup di sesi app ini. */
  reminderDismissed: boolean
  dismissReminder: () => void
  setStatus: (status: VaultStatus) => void
  refreshInfo: () => Promise<void>
  setOnboardingRecovery: (v: boolean) => void
}

export const useVaultStore = create<VaultState>()((set) => ({
  status: null,
  info: null,
  onboardingRecovery: false,
  reminderDismissed: false,
  dismissReminder: () => set({ reminderDismissed: true }),
  setStatus: (status) => {
    set({ status })
    void window.api.vault.info().then((info) => set({ info }))
  },
  refreshInfo: async () => set({ info: await window.api.vault.info() }),
  setOnboardingRecovery: (onboardingRecovery) => set({ onboardingRecovery })
}))

/** Ambil status awal dan dengarkan perubahan dari main (auto-lock, menu Lock now). */
export function subscribeVault(): () => void {
  const { setStatus } = useVaultStore.getState()
  void window.api.vault.status().then(setStatus)
  return window.api.vault.onChanged(setStatus)
}
