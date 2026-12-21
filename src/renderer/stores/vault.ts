import { create } from 'zustand'
import type { VaultStatus } from '@shared/vault'

interface VaultState {
  /** null = belum diketahui (sedang memuat). */
  status: VaultStatus | null
  setStatus: (status: VaultStatus) => void
}

export const useVaultStore = create<VaultState>()((set) => ({
  status: null,
  setStatus: (status) => set({ status })
}))

/** Ambil status awal dan dengarkan perubahan dari main (auto-lock, menu Lock now). */
export function subscribeVault(): () => void {
  const { setStatus } = useVaultStore.getState()
  void window.api.vault.status().then(setStatus)
  return window.api.vault.onChanged(setStatus)
}
