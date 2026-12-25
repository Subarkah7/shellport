import { create } from 'zustand'

export const SECTIONS = ['hosts', 'keychain', 'forwarding', 'snippets', 'settings'] as const
export type Section = (typeof SECTIONS)[number]

export type Theme = 'light' | 'dark'

interface UiState {
  section: Section
  theme: Theme
  aboutOpen: boolean
  setAboutOpen: (open: boolean) => void
  setSection: (section: Section) => void
  toggleTheme: () => void
}

const THEME_KEY = 'shellport.theme'

/** Preferensi tampilan (bukan rahasia) disimpan di localStorage; default mengikuti sistem. */
function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    /* storage tidak tersedia */
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export const useUiStore = create<UiState>()((set) => ({
  section: 'hosts',
  theme: initialTheme(),
  aboutOpen: false,
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
  setSection: (section) => set({ section }),
  toggleTheme: () =>
    set((s) => {
      const theme: Theme = s.theme === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem(THEME_KEY, theme)
      } catch {
        /* abaikan */
      }
      return { theme }
    })
}))
