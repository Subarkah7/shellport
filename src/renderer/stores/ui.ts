import { create } from 'zustand'

export const SECTIONS = ['hosts', 'keychain', 'forwarding', 'snippets', 'settings'] as const
export type Section = (typeof SECTIONS)[number]

export type Theme = 'light' | 'dark'

interface UiState {
  section: Section
  theme: Theme
  setSection: (section: Section) => void
  toggleTheme: () => void
}

export const useUiStore = create<UiState>()((set) => ({
  section: 'hosts',
  theme: 'dark',
  setSection: (section) => set({ section }),
  toggleTheme: () => set((s) => ({ theme: s.theme === 'dark' ? 'light' : 'dark' }))
}))
