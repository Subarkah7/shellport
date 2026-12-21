import { create } from 'zustand'
import type { HostSummary } from '@shared/hosts'
import type { SessionStatus, SessionStatusKind } from '@shared/session'
import { RECONNECT_MAX_ATTEMPTS, reconnectDelay } from '@renderer/lib/backoff'
import {
  leaf,
  leaves,
  nextLeaf,
  removeLeaf,
  setRatio,
  splitLeaf,
  type PaneNode,
  type SplitDirection
} from '@renderer/lib/panes'
import {
  createTerminal,
  disposeAllTerminals,
  disposeTerminal,
  getTerminal,
  setFocusHandler,
  writeStatusLine
} from '@renderer/features/terminal/registry'
import { useSettingsStore } from './settings'

export interface SessionInfo {
  id: string
  hostId: string
  title: string
  color: string | null
  status: SessionStatusKind
  message?: string
  reconnectable?: boolean
  /** Percobaan auto-reconnect saat ini (0 = tidak sedang reconnect). */
  attempt: number
  /** Epoch ms percobaan berikutnya, untuk hitung mundur di banner. */
  nextRetryAt?: number
}

export interface TerminalTab {
  kind: 'terminal'
  id: string
  root: PaneNode
  focused: string
}

export interface SftpTab {
  kind: 'sftp'
  id: string
  sftpId: string
  hostId: string
  title: string
  color: string | null
}

export type WorkspaceTab = TerminalTab | SftpTab

export const isTerminal = (t: WorkspaceTab): t is TerminalTab => t.kind === 'terminal'

/** 'home' = tab non-terminal (Hosts, Keychain, ...). */
export type ActiveTab = 'home' | string

interface SessionsState {
  sessions: Record<string, SessionInfo>
  tabs: WorkspaceTab[]
  active: ActiveTab
  /** Sesi yang sedang menampilkan bar pencarian. */
  searchFor: string | null
  setActive: (tab: ActiveTab) => void
  openSession: (host: HostSummary, password?: string) => string
  splitPane: (host: HostSummary, direction: SplitDirection, password?: string) => string | null
  closePane: (sessionId: string) => void
  closeTab: (tabId: string) => void
  focusPane: (sessionId: string) => void
  focusNextPane: () => void
  resizeSplit: (tabId: string, splitId: string, ratio: number) => void
  reconnect: (sessionId: string, password?: string) => void
  cancelReconnect: (sessionId: string) => void
  setSearch: (sessionId: string | null) => void
  closeAllLocal: () => void
  addSftpTab: (tab: Omit<SftpTab, 'kind' | 'id'>) => string
  removeTab: (tabId: string) => void
}

/** Ukuran awal sebelum terminal di-fit; diperbarui lewat resize setelah tampil. */
const INITIAL_SIZE = { cols: 120, rows: 32 }

const unsubscribers = new Map<string, () => void>()
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearRetry(id: string): void {
  const t = retryTimers.get(id)
  if (t) clearTimeout(t)
  retryTimers.delete(id)
}

export function tabOfSession(tabs: WorkspaceTab[], sessionId: string): TerminalTab | undefined {
  return tabs.filter(isTerminal).find((t) => leaves(t.root).includes(sessionId))
}

export const useSessionsStore = create<SessionsState>()((set, get) => {
  const patchSession = (id: string, patch: Partial<SessionInfo>): void =>
    set((st) =>
      st.sessions[id]
        ? { sessions: { ...st.sessions, [id]: { ...st.sessions[id]!, ...patch } } }
        : {}
    )

  function onStatus(id: string, s: SessionStatus): void {
    const prev = get().sessions[id]
    if (!prev) return
    if (s.status === 'connected') {
      clearRetry(id)
      patchSession(id, {
        status: 'connected',
        message: undefined,
        reconnectable: false,
        attempt: 0,
        nextRetryAt: undefined
      })
      return
    }
    patchSession(id, { status: s.status, message: s.message, reconnectable: s.reconnectable })
    if (s.status !== 'error' && s.status !== 'disconnected') return

    writeStatusLine(id, s.message ?? 'Terputus')
    const auto = useSettingsStore.getState().settings.terminal.autoReconnect
    // Lanjutkan rantai reconnect jika koneksi putus tak terduga, atau percobaan sebelumnya gagal.
    const inRetryChain = prev.attempt > 0
    if (auto && (s.reconnectable || inRetryChain) && prev.attempt < RECONNECT_MAX_ATTEMPTS) {
      scheduleRetry(id, prev.attempt + 1)
    } else if (inRetryChain) {
      patchSession(id, { attempt: 0, nextRetryAt: undefined })
    }
  }

  function scheduleRetry(id: string, attempt: number): void {
    clearRetry(id)
    const delay = reconnectDelay(attempt)
    patchSession(id, { attempt, nextRetryAt: Date.now() + delay })
    retryTimers.set(
      id,
      setTimeout(() => {
        retryTimers.delete(id)
        start(id)
      }, delay)
    )
  }

  /** Mulai (atau ulangi) koneksi untuk sesi `id`. */
  function start(id: string, password?: string): void {
    const s = get().sessions[id]
    if (!s) return
    patchSession(id, { status: 'connecting', message: undefined, nextRetryAt: undefined })
    const entry = getTerminal(id)
    const size = entry ? { cols: entry.term.cols, rows: entry.term.rows } : INITIAL_SIZE
    window.api.session.open({ sessionId: id, hostId: s.hostId, password, ...size }).catch(() => {
      patchSession(id, { status: 'error', message: 'Gagal membuka sesi' })
    })
  }

  /** Buat sesi + terminal + langganan event (sebelum koneksi dimulai). */
  function createSession(host: HostSummary): string {
    const id = crypto.randomUUID()
    createTerminal(id, useSettingsStore.getState().settings.terminal)
    const offData = window.api.session.onData(id, (chunk) => getTerminal(id)?.term.write(chunk))
    const offStatus = window.api.session.onStatus(id, (s) => onStatus(id, s))
    unsubscribers.set(id, () => {
      offData()
      offStatus()
    })
    set((st) => ({
      sessions: {
        ...st.sessions,
        [id]: {
          id,
          hostId: host.id,
          title: host.label,
          color: host.color,
          status: 'connecting',
          attempt: 0
        }
      }
    }))
    return id
  }

  function destroySession(id: string): void {
    clearRetry(id)
    void window.api.session.close(id).catch(() => {})
    unsubscribers.get(id)?.()
    unsubscribers.delete(id)
    disposeTerminal(id)
    set((st) => {
      const sessions = { ...st.sessions }
      delete sessions[id]
      return { sessions, searchFor: st.searchFor === id ? null : st.searchFor }
    })
  }

  setFocusHandler((id) => {
    const tab = tabOfSession(get().tabs, id)
    if (tab && tab.focused !== id) {
      set((st) => ({ tabs: st.tabs.map((t) => (t.id === tab.id ? { ...tab, focused: id } : t)) }))
    }
  })

  return {
    sessions: {},
    tabs: [],
    active: 'home',
    searchFor: null,

    setActive: (active) => set({ active }),

    openSession: (host, password) => {
      const id = createSession(host)
      const tab: TerminalTab = {
        kind: 'terminal',
        id: crypto.randomUUID(),
        root: leaf(id),
        focused: id
      }
      set((st) => ({ tabs: [...st.tabs, tab], active: tab.id }))
      start(id, password)
      return id
    },

    splitPane: (host, direction, password) => {
      const { tabs, active } = get()
      const tab = tabs.find((t) => t.id === active)
      if (!tab || !isTerminal(tab)) return null
      const id = createSession(host)
      const root = splitLeaf(tab.root, tab.focused, id, direction, crypto.randomUUID())
      set((st) => ({
        tabs: st.tabs.map((t) => (t.id === tab.id ? { ...t, root, focused: id } : t))
      }))
      start(id, password)
      return id
    },

    closePane: (sessionId) => {
      const tab = tabOfSession(get().tabs, sessionId)
      destroySession(sessionId)
      if (!tab) return
      const root = removeLeaf(tab.root, sessionId)
      if (!root) {
        get().removeTab(tab.id)
        return
      }
      const focused = tab.focused === sessionId ? leaves(root)[0]! : tab.focused
      set((st) => ({ tabs: st.tabs.map((t) => (t.id === tab.id ? { ...tab, root, focused } : t)) }))
    },

    /** Tutup tab terminal (semua pane-nya). Tab SFTP ditutup lewat store SFTP. */
    closeTab: (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId)
      if (!tab || !isTerminal(tab)) return
      for (const id of leaves(tab.root)) get().closePane(id)
    },

    addSftpTab: (fields) => {
      const tab: SftpTab = { kind: 'sftp', id: crypto.randomUUID(), ...fields }
      set((st) => ({ tabs: [...st.tabs, tab], active: tab.id }))
      return tab.id
    },

    removeTab: (tabId) => {
      const { tabs, active } = get()
      const idx = tabs.findIndex((t) => t.id === tabId)
      if (idx < 0) return
      const remaining = tabs.filter((t) => t.id !== tabId)
      const neighbor = remaining[Math.min(idx, remaining.length - 1)]
      set({ tabs: remaining, active: active === tabId ? (neighbor?.id ?? 'home') : active })
    },

    focusPane: (sessionId) => {
      const tab = tabOfSession(get().tabs, sessionId)
      if (!tab) return
      set((st) => ({
        tabs: st.tabs.map((t) => (t.id === tab.id ? { ...t, focused: sessionId } : t))
      }))
      getTerminal(sessionId)?.term.focus()
    },

    focusNextPane: () => {
      const tab = get().tabs.find((t) => t.id === get().active)
      if (tab && isTerminal(tab)) get().focusPane(nextLeaf(tab.root, tab.focused))
    },

    resizeSplit: (tabId, splitId, ratio) =>
      set((st) => ({
        tabs: st.tabs.map((t) =>
          t.id === tabId && isTerminal(t) ? { ...t, root: setRatio(t.root, splitId, ratio) } : t
        )
      })),

    reconnect: (sessionId, password) => {
      const s = get().sessions[sessionId]
      if (!s || s.status === 'connected' || s.status === 'connecting') return
      clearRetry(sessionId)
      patchSession(sessionId, { attempt: 0 })
      writeStatusLine(sessionId, 'Menyambung ulang…')
      start(sessionId, password)
    },

    cancelReconnect: (sessionId) => {
      clearRetry(sessionId)
      patchSession(sessionId, { attempt: 0, nextRetryAt: undefined })
    },

    setSearch: (searchFor) => set({ searchFor }),

    /** Saat vault terkunci main sudah menutup semua sesi; bersihkan sisi renderer. */
    closeAllLocal: () => {
      for (const id of [...retryTimers.keys()]) clearRetry(id)
      for (const off of unsubscribers.values()) off()
      unsubscribers.clear()
      disposeAllTerminals()
      set({ sessions: {}, tabs: [], active: 'home', searchFor: null })
    }
  }
})
