import { create } from 'zustand'
import type { HostSummary } from '@shared/hosts'
import { useSessionsStore } from '@renderer/stores/sessions'

interface PasswordPromptState {
  host: HostSummary | null
  ask: (host: HostSummary) => void
  dismiss: () => void
}

export const usePasswordPrompt = create<PasswordPromptState>()((set) => ({
  host: null,
  ask: (host) => set({ host }),
  dismiss: () => set({ host: null })
}))

/** Buka sesi SSH; minta password dulu jika host memakai password tapi tidak menyimpannya. */
export function connectHost(host: HostSummary): void {
  if (host.authType === 'password' && !host.hasPassword) {
    usePasswordPrompt.getState().ask(host)
    return
  }
  useSessionsStore.getState().openSession(host)
}
