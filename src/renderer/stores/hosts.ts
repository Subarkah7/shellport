import { create } from 'zustand'
import type { GroupSummary, HostSummary, KeySummary } from '@shared/hosts'

/** 'all' | 'ungrouped' | id grup */
export type GroupFilter = 'all' | 'ungrouped' | string
export type HostView = 'grid' | 'list'

interface HostsState {
  hosts: HostSummary[]
  groups: GroupSummary[]
  keys: KeySummary[]
  loaded: boolean
  groupFilter: GroupFilter
  query: string
  view: HostView
  /** Dialog import terbuka (bisa dibuka dari command palette). */
  importOpen: boolean
  setImportOpen: (open: boolean) => void
  load: () => Promise<void>
  setGroupFilter: (filter: GroupFilter) => void
  setQuery: (query: string) => void
  setView: (view: HostView) => void
}

export const useHostsStore = create<HostsState>()((set, get) => ({
  hosts: [],
  groups: [],
  keys: [],
  loaded: false,
  groupFilter: 'all',
  query: '',
  view: 'grid',
  importOpen: false,
  setImportOpen: (importOpen) => set({ importOpen }),
  load: async () => {
    const [hosts, groups, keys] = await Promise.all([
      window.api.hosts.list(),
      window.api.groups.list(),
      window.api.keys.list()
    ])
    const { groupFilter } = get()
    const filterStillValid =
      groupFilter === 'all' ||
      groupFilter === 'ungrouped' ||
      groups.some((g) => g.id === groupFilter)
    set({ hosts, groups, keys, loaded: true, groupFilter: filterStillValid ? groupFilter : 'all' })
  },
  setGroupFilter: (groupFilter) => set({ groupFilter }),
  setQuery: (query) => set({ query }),
  setView: (view) => set({ view })
}))
