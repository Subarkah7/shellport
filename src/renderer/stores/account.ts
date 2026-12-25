import { create } from 'zustand'
import type { AccountSummary } from '@shared/account'

interface AccountStore {
  summary: AccountSummary | null
  load: () => Promise<void>
  subscribe: () => () => void
}

export const useAccountStore = create<AccountStore>()((set) => ({
  summary: null,
  load: async () => set({ summary: await window.api.account.summary() }),
  subscribe: () => window.api.account.onStatus((summary) => set({ summary }))
}))
