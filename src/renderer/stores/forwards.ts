import { create } from 'zustand'
import type { ForwardSummary } from '@shared/forwards'

interface ForwardsState {
  forwards: ForwardSummary[]
  loaded: boolean
  load: () => Promise<void>
  /** Berlangganan perubahan status dari main. Mengembalikan unsubscribe. */
  subscribe: () => () => void
}

export const useForwardsStore = create<ForwardsState>()((set) => ({
  forwards: [],
  loaded: false,
  load: async () => set({ forwards: await window.api.forwards.list(), loaded: true }),
  subscribe: () =>
    window.api.forwards.onStatus(({ id, status }) =>
      set((st) => ({ forwards: st.forwards.map((f) => (f.id === id ? { ...f, status } : f)) }))
    )
}))
