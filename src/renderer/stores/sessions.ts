import { create } from 'zustand'
import type { HostSummary } from '@shared/hosts'
import type { SessionStatus, SessionStatusKind } from '@shared/session'

export interface SessionTab {
  id: string
  hostId: string
  title: string
  color: string | null
  status: SessionStatusKind
  message?: string
}

/** 'home' = tab non-terminal (Hosts, Keychain, ...). */
export type ActiveTab = 'home' | string

interface SessionsState {
  tabs: SessionTab[]
  active: ActiveTab
  setActive: (tab: ActiveTab) => void
  openSession: (host: HostSummary, password?: string) => string
  closeSession: (id: string) => void
  closeAllLocal: () => void
}

/** Ukuran awal sebelum terminal di-fit; diperbarui lewat resize setelah mount. */
const INITIAL_SIZE = { cols: 120, rows: 32 }

/**
 * Pipa data per sesi. Dibuat saat sesi dibuka (sebelum `session.open`) sehingga tidak ada
 * output yang hilang. Output ditampung sampai komponen terminal memasang writer.
 */
interface Pipe {
  buffer: Uint8Array[]
  writer: ((chunk: Uint8Array) => void) | null
  dispose: () => void
}
const pipes = new Map<string, Pipe>()

export function attachTerminal(id: string, writer: (chunk: Uint8Array) => void): () => void {
  const pipe = pipes.get(id)
  if (!pipe) return () => {}
  for (const chunk of pipe.buffer) writer(chunk)
  pipe.buffer = []
  pipe.writer = writer
  return () => {
    if (pipe.writer === writer) pipe.writer = null
  }
}

export const useSessionsStore = create<SessionsState>()((set, get) => ({
  tabs: [],
  active: 'home',

  setActive: (active) => set({ active }),

  openSession: (host, password) => {
    const id = crypto.randomUUID()
    const pipe: Pipe = { buffer: [], writer: null, dispose: () => {} }
    const offData = window.api.session.onData(id, (chunk) => {
      if (pipe.writer) pipe.writer(chunk)
      else pipe.buffer.push(chunk)
    })
    const offStatus = window.api.session.onStatus(id, (s: SessionStatus) => {
      set((st) => ({
        tabs: st.tabs.map((t) => (t.id === id ? { ...t, status: s.status, message: s.message } : t))
      }))
    })
    pipe.dispose = () => {
      offData()
      offStatus()
    }
    pipes.set(id, pipe)

    set((st) => ({
      tabs: [
        ...st.tabs,
        { id, hostId: host.id, title: host.label, color: host.color, status: 'connecting' }
      ],
      active: id
    }))

    window.api.session
      .open({ sessionId: id, hostId: host.id, password, ...INITIAL_SIZE })
      .catch(() => {
        set((st) => ({
          tabs: st.tabs.map((t) =>
            t.id === id ? { ...t, status: 'error', message: 'Gagal membuka sesi' } : t
          )
        }))
      })
    return id
  },

  closeSession: (id) => {
    void window.api.session.close(id).catch(() => {})
    pipes.get(id)?.dispose()
    pipes.delete(id)
    const { tabs, active } = get()
    const idx = tabs.findIndex((t) => t.id === id)
    const remaining = tabs.filter((t) => t.id !== id)
    let nextActive = active
    if (active === id) {
      const neighbor = remaining[Math.min(idx, remaining.length - 1)]
      nextActive = neighbor ? neighbor.id : 'home'
    }
    set({ tabs: remaining, active: nextActive })
  },

  /** Saat vault terkunci main sudah menutup semua sesi; bersihkan sisi renderer. */
  closeAllLocal: () => {
    for (const pipe of pipes.values()) pipe.dispose()
    pipes.clear()
    set({ tabs: [], active: 'home' })
  }
}))
