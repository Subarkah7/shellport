import { useEffect } from 'react'
import type { UiCommand } from '@shared/settings'
import { isTerminal, useSessionsStore } from '@renderer/stores/sessions'
import { useUiStore } from '@renderer/stores/ui'
import { closeWorkspaceTab } from '@renderer/features/sftp/actions'
import { usePalette } from '@renderer/features/palette/store'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { reconnectSession, splitFocused } from './connect'

/** Menjalankan perintah dari menu aplikasi (accelerator) di renderer. */
export function runUiCommand(command: UiCommand): void {
  const store = useSessionsStore.getState()
  const { tabs, active, sessions } = store
  const tab = tabs.find((t) => t.id === active)
  const focused = tab && isTerminal(tab) ? sessions[tab.focused] : undefined

  switch (command) {
    case 'split-right':
      return void splitFocused('row')
    case 'split-down':
      return void splitFocused('column')
    case 'close-pane':
      if (focused) store.closePane(focused.id)
      else if (tab?.kind === 'sftp') closeWorkspaceTab(tab.id)
      return
    case 'find':
      if (focused) store.setSearch(store.searchFor === focused.id ? null : focused.id)
      return
    case 'reconnect':
      if (focused && (focused.status === 'error' || focused.status === 'disconnected')) {
        void reconnectSession(focused.id)
      }
      return
    case 'focus-next-pane':
      return store.focusNextPane()
    case 'next-tab':
    case 'prev-tab': {
      if (tabs.length === 0) return
      const order = ['home', ...tabs.map((t) => t.id)]
      const i = order.indexOf(active)
      const next = order[(i + (command === 'next-tab' ? 1 : -1) + order.length) % order.length]!
      return store.setActive(next)
    }
    case 'go-home':
      return store.setActive('home')
    case 'command-palette':
      return usePalette.getState().setOpen(!usePalette.getState().open)
    case 'toggle-snippets':
      return useSnippetsStore.getState().togglePanel()
    case 'about':
      return // ditangani AboutDialog (di luar VaultGate, agar bisa dibuka saat terkunci)
    case 'open-settings':
      useUiStore.getState().setSection('settings')
      return store.setActive('home')
    default: {
      // tab-1 … tab-9 (tab-9 = tab terakhir, seperti browser)
      const n = Number(command.slice(4))
      const target = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1]
      if (target) store.setActive(target.id)
    }
  }
}

export function useUiCommands(): void {
  useEffect(() => window.api.ui.onCommand(runUiCommand), [])
}
