import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { IpcEvents } from '../shared/channels'
import type { UiCommand } from '../shared/settings'

export interface MenuActions {
  lockNow: () => void
}

const isMac = process.platform === 'darwin'

/**
 * Shortcut terminal. Di Windows/Linux memakai Ctrl+Shift karena Ctrl+W/D/F/T dipakai shell
 * (hapus kata, EOF, maju karakter, ...). Di macOS memakai Cmd seperti Terminal/iTerm.
 */
type ShortcutCommand = Exclude<UiCommand, `tab-${number}` | 'about'>

export const SHORTCUTS: Record<ShortcutCommand, string> = {
  'split-right': isMac ? 'Cmd+D' : 'Ctrl+Shift+D',
  'split-down': isMac ? 'Cmd+Shift+D' : 'Ctrl+Shift+E',
  'close-pane': isMac ? 'Cmd+W' : 'Ctrl+Shift+W',
  find: isMac ? 'Cmd+F' : 'Ctrl+Shift+F',
  reconnect: isMac ? 'Cmd+Shift+R' : 'Ctrl+Shift+R',
  'next-tab': isMac ? 'Cmd+Shift+]' : 'Ctrl+Tab',
  'prev-tab': isMac ? 'Cmd+Shift+[' : 'Ctrl+Shift+Tab',
  'focus-next-pane': isMac ? 'Cmd+]' : 'Ctrl+Shift+]',
  'go-home': isMac ? 'Cmd+Shift+H' : 'Ctrl+Shift+H',
  'open-settings': isMac ? 'Cmd+,' : 'Ctrl+,',
  // Ctrl+K di shell = hapus sampai akhir baris, jadi Windows/Linux pakai Ctrl+Shift+K.
  'command-palette': isMac ? 'Cmd+K' : 'Ctrl+Shift+K',
  'toggle-snippets': isMac ? 'Cmd+Shift+S' : 'Ctrl+Shift+S'
}

function send(command: UiCommand): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send(IpcEvents.uiCommand, command)
}

function item(label: string, command: ShortcutCommand): MenuItemConstructorOptions {
  return { label, accelerator: SHORTCUTS[command], click: () => send(command) }
}

export function buildAppMenu(actions: MenuActions, opts: { dev: boolean }): void {
  const tabItems: MenuItemConstructorOptions[] = Array.from({ length: 9 }, (_, i) => ({
    label: `Tab ${i + 1}`,
    accelerator: `${isMac ? 'Cmd' : 'Alt'}+${i + 1}`,
    click: () => send(`tab-${i + 1}` as UiCommand)
  }))

  // Dialog About in-app (sama di semua OS) menggantikan panel native.
  const about: MenuItemConstructorOptions = {
    label: 'Tentang Shellport',
    click: () => send('about')
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            role: 'appMenu' as const,
            submenu: [
              about,
              { type: 'separator' as const },
              item('Settings…', 'open-settings'),
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'File',
      submenu: [
        item('Hosts', 'go-home'),
        item('Command palette', 'command-palette'),
        { type: 'separator' },
        item('Tutup pane / tab', 'close-pane'),
        item('Reconnect', 'reconnect'),
        { type: 'separator' },
        { label: 'Lock now', accelerator: 'CmdOrCtrl+Shift+L', click: actions.lockNow },
        ...(isMac
          ? []
          : [
              { type: 'separator' as const },
              item('Settings…', 'open-settings'),
              { role: 'quit' as const }
            ])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        item('Cari di terminal', 'find')
      ]
    },
    {
      label: 'Terminal',
      submenu: [
        item('Split ke kanan', 'split-right'),
        item('Split ke bawah', 'split-down'),
        item('Pane berikutnya', 'focus-next-pane'),
        item('Panel snippet', 'toggle-snippets'),
        { type: 'separator' },
        item('Tab berikutnya', 'next-tab'),
        item('Tab sebelumnya', 'prev-tab'),
        ...tabItems
      ]
    },
    {
      label: 'View',
      submenu: [
        // Reload memutus semua sesi SSH: hanya tersedia saat development.
        ...(opts.dev
          ? [
              { role: 'reload' as const },
              { role: 'toggleDevTools' as const },
              { type: 'separator' as const }
            ]
          : []),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' },
    ...(isMac ? [] : [{ label: 'Help', submenu: [about] }])
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
