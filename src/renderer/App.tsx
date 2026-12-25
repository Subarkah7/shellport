import { useEffect, useState } from 'react'
import { KeyRound, Lock, Moon, Network, Server, Settings, SquareCode, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { AppInfo } from '@shared/ipc'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useUiStore, type Section } from '@renderer/stores/ui'
import { VaultGate } from '@renderer/features/vault/VaultGate'
import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import { Toaster } from '@renderer/components/Toaster'
import { AboutDialog } from '@renderer/features/about/AboutDialog'
import { HostsView } from '@renderer/features/hosts/HostsView'
import { KeychainView } from '@renderer/features/keys/KeychainView'
import { HostKeyDialog } from '@renderer/features/terminal/HostKeyDialog'
import { TabBar } from '@renderer/features/terminal/TabBar'
import { TabPanes } from '@renderer/features/terminal/PaneTree'
import { SftpView } from '@renderer/features/sftp/SftpView'
import { ForwardingView } from '@renderer/features/forwarding/ForwardingView'
import { SnippetsView } from '@renderer/features/snippets/SnippetsView'
import { SnippetsPanel } from '@renderer/features/snippets/SnippetsPanel'
import { RunSnippetDialog } from '@renderer/features/snippets/RunSnippetDialog'
import { useSnippetRun } from '@renderer/features/snippets/run'
import { CommandPalette } from '@renderer/features/palette/CommandPalette'
import { useForwardsStore } from '@renderer/stores/forwards'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { applyTerminalSettings } from '@renderer/features/terminal/registry'
import { useUiCommands } from '@renderer/features/terminal/useUiCommands'
import { SettingsView } from '@renderer/features/settings/SettingsView'
import { useSettingsStore } from '@renderer/stores/settings'
import { PasswordPromptDialog } from '@renderer/features/terminal/PasswordPromptDialog'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useUpdateStore } from '@renderer/stores/update'
import { UpdateBanner, UpdateRestartDialog } from '@renderer/features/update/UpdateBanner'
import { RecoveryReminder } from '@renderer/features/vault/RecoveryKeyDialog'
import { SyncIndicator } from '@renderer/features/account/SyncIndicator'
import { useAccountStore } from '@renderer/stores/account'
import { useHostsStore } from '@renderer/stores/hosts'

const NAV: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'hosts', label: 'Hosts', icon: Server },
  { id: 'keychain', label: 'Keychain', icon: KeyRound },
  { id: 'forwarding', label: 'Port Forwarding', icon: Network },
  { id: 'snippets', label: 'Snippets', icon: SquareCode },
  { id: 'settings', label: 'Settings', icon: Settings }
]

function App(): React.JSX.Element {
  const theme = useUiStore((s) => s.theme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  return (
    <ErrorBoundary area="aplikasi">
      <VaultGate>
        <Workspace />
      </VaultGate>
      <AboutDialog />
      <Toaster />
    </ErrorBoundary>
  )
}

function Workspace(): React.JSX.Element {
  const { section, setSection, theme, toggleTheme } = useUiStore()
  const { tabs, active, setActive } = useSessionsStore()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const terminalSettings = useSettingsStore((s) => s.settings.terminal)

  const snippetPanelOpen = useSnippetsStore((s) => s.panelOpen)
  const snippetError = useSnippetRun((s) => s.error)
  const activeIsTerminal = tabs.some((t) => t.id === active && t.kind === 'terminal')

  useEffect(() => {
    void window.api.app.info().then(setInfo)
    void useSettingsStore.getState().load()
    void useForwardsStore.getState().load()
    void useUpdateStore.getState().load()
    void useAccountStore.getState().load()
    const offAccount = useAccountStore.getState().subscribe()
    // Data dari perangkat lain masuk lewat sync → muat ulang daftar.
    const offData = window.api.account.onDataChanged(() => {
      void useHostsStore.getState().load()
      void useForwardsStore.getState().load()
      void useSnippetsStore.getState().load()
    })
    const offUpdate = useUpdateStore.getState().subscribe()
    const offForwards = useForwardsStore.getState().subscribe()
    return () => {
      offAccount()
      offData()
      offUpdate()
      offForwards()
    }
  }, [])

  // Terapkan perubahan tema/font/cursor ke semua terminal yang terbuka.
  useEffect(() => applyTerminalSettings(terminalSettings), [terminalSettings])

  useUiCommands()

  const current = NAV.find((n) => n.id === section)

  return (
    <div className="flex h-screen bg-background text-foreground">
      <aside className="flex w-56 flex-col border-r bg-sidebar p-3">
        <div className="mb-4 px-2 text-lg font-semibold tracking-tight">Shellport</div>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => {
                setSection(id)
                setActive('home')
              }}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                section === id &&
                  active === 'home' &&
                  'bg-accent font-medium text-accent-foreground'
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </nav>
        <SyncIndicator />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void window.api.vault.lock()}
          className="justify-start"
          title="Lock now (Cmd/Ctrl+Shift+L)"
        >
          <Lock />
          Lock now
        </Button>
        <Button variant="ghost" size="sm" onClick={toggleTheme} className="justify-start">
          {theme === 'dark' ? <Sun /> : <Moon />}
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </Button>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <TabBar homeLabel={current?.label ?? 'Home'} />
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <section className={cn('min-h-0 flex-1', active !== 'home' && 'hidden')}>
              <ErrorBoundary key={section} area={`halaman ${current?.label ?? ''}`}>
                {section === 'hosts' ? (
                  <HostsView />
                ) : section === 'keychain' ? (
                  <KeychainView />
                ) : section === 'forwarding' ? (
                  <ForwardingView />
                ) : section === 'snippets' ? (
                  <SnippetsView />
                ) : (
                  <SettingsView />
                )}
              </ErrorBoundary>
            </section>
            {/* Terminal tetap ter-mount saat tab lain aktif agar buffer & scrollback tidak hilang. */}
            {tabs.map((t) => (
              <section
                key={t.id}
                className={cn('min-h-0 flex-1', active !== t.id && 'hidden')}
                aria-hidden={active !== t.id}
              >
                <ErrorBoundary area="tab ini">
                  {t.kind === 'terminal' ? (
                    <TabPanes tab={t} visible={active === t.id} />
                  ) : (
                    <SftpView sftpId={t.sftpId} />
                  )}
                </ErrorBoundary>
              </section>
            ))}
          </div>
          {activeIsTerminal && snippetPanelOpen && <SnippetsPanel />}
        </div>
        {snippetError && (
          <div
            role="alert"
            data-testid="snippet-error"
            className="flex items-center gap-3 border-t bg-amber-500/10 px-4 py-1.5 text-xs"
          >
            {snippetError}
            <button
              className="ml-auto underline"
              onClick={() => useSnippetRun.getState().setError(null)}
            >
              tutup
            </button>
          </div>
        )}
        <UpdateBanner />
        <UpdateRestartDialog />
        <RecoveryReminder />
        <RunSnippetDialog />
        <CommandPalette />
        <HostKeyDialog />
        <PasswordPromptDialog />
        <footer className="border-t px-4 py-1.5 text-xs text-muted-foreground">
          {info
            ? `${info.name} ${info.version} · Electron ${info.versions.electron} · Node ${info.versions.node}`
            : '…'}
        </footer>
      </main>
    </div>
  )
}

export default App
