import { create } from 'zustand'
import type { SnippetSummary } from '@shared/snippets'

interface SnippetsState {
  snippets: SnippetSummary[]
  loaded: boolean
  /** Panel snippet di samping terminal terbuka. */
  panelOpen: boolean
  load: () => Promise<void>
  togglePanel: () => void
}

export const useSnippetsStore = create<SnippetsState>()((set) => ({
  snippets: [],
  loaded: false,
  panelOpen: false,
  load: async () => set({ snippets: await window.api.snippets.list(), loaded: true }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen }))
}))
