import { create } from 'zustand'
import type { HostSummary } from '@shared/hosts'
import type { SplitDirection } from '@renderer/lib/panes'
import { useHostsStore } from '@renderer/stores/hosts'
import { isTerminal, useSessionsStore } from '@renderer/stores/sessions'

interface PasswordPromptState {
  host: HostSummary | null
  onPassword: ((password: string) => void) | null
  ask: (host: HostSummary, onPassword: (password: string) => void) => void
  dismiss: () => void
}

export const usePasswordPrompt = create<PasswordPromptState>()((set) => ({
  host: null,
  onPassword: null,
  ask: (host, onPassword) => set({ host, onPassword }),
  dismiss: () => set({ host: null, onPassword: null })
}))

/** Host yang memakai password tapi tidak menyimpannya: minta password sekali pakai. */
export function withPassword(host: HostSummary, run: (password?: string) => void): void {
  if (host.authType === 'password' && !host.hasPassword) {
    usePasswordPrompt.getState().ask(host, (pw) => run(pw))
    return
  }
  run()
}

async function findHost(hostId: string): Promise<HostSummary | undefined> {
  const store = useHostsStore.getState()
  if (!store.loaded) await store.load()
  return useHostsStore.getState().hosts.find((h) => h.id === hostId)
}

/** Buka host di tab baru. */
export function connectHost(host: HostSummary): void {
  withPassword(host, (pw) => useSessionsStore.getState().openSession(host, pw))
}

/** Split pane aktif dengan sesi baru ke host yang sama. */
export async function splitFocused(direction: SplitDirection): Promise<void> {
  const { tabs, active, sessions } = useSessionsStore.getState()
  const tab = tabs.find((t) => t.id === active)
  const session = tab && isTerminal(tab) ? sessions[tab.focused] : undefined
  if (!session) return
  const host = await findHost(session.hostId)
  if (!host) return
  withPassword(host, (pw) => useSessionsStore.getState().splitPane(host, direction, pw))
}

/** Reconnect manual sebuah sesi (meminta password lagi bila tidak tersimpan). */
export async function reconnectSession(sessionId: string): Promise<void> {
  const session = useSessionsStore.getState().sessions[sessionId]
  if (!session) return
  const host = await findHost(session.hostId)
  if (!host) return
  withPassword(host, (pw) => useSessionsStore.getState().reconnect(sessionId, pw))
}
