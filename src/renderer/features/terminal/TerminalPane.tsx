import { useEffect, useRef, useState } from 'react'
import { RotateCw, X } from 'lucide-react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useSettingsStore } from '@renderer/stores/settings'
import { reconnectSession } from './connect'
import { attachTerminal, getTerminal, safeFit, terminalBackground } from './registry'
import { SearchBar } from './SearchBar'

export function TerminalPane({
  sessionId,
  visible,
  focused,
  showFocus
}: {
  sessionId: string
  /** Tab ini sedang ditampilkan. */
  visible: boolean
  focused: boolean
  /** Tampilkan penanda fokus (hanya saat tab punya >1 pane). */
  showFocus: boolean
}): React.JSX.Element | null {
  const containerRef = useRef<HTMLDivElement>(null)
  const session = useSessionsStore((s) => s.sessions[sessionId])
  const searchOpen = useSessionsStore((s) => s.searchFor === sessionId)
  const { focusPane, closePane, cancelReconnect, setSearch } = useSessionsStore.getState()
  const terminalSettings = useSettingsStore((s) => s.settings.terminal)

  // Pasang elemen terminal (yang hidup di registry) ke pane ini.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const detach = attachTerminal(sessionId, container)
    const entry = getTerminal(sessionId)
    const observer = new ResizeObserver(() => entry && safeFit(entry))
    observer.observe(container)
    return () => {
      observer.disconnect()
      detach()
    }
  }, [sessionId])

  useEffect(() => {
    if (!visible || !focused) return
    const id = requestAnimationFrame(() => {
      const entry = getTerminal(sessionId)
      if (!entry) return
      safeFit(entry)
      if (!searchOpen) entry.term.focus()
    })
    return () => cancelAnimationFrame(id)
  }, [visible, focused, sessionId, searchOpen])

  if (!session) return null

  return (
    <div
      className={cn(
        'relative flex h-full min-h-0 min-w-0 flex-col',
        showFocus && focused && 'outline outline-1 -outline-offset-1 outline-sky-500/70'
      )}
      style={{ background: terminalBackground(terminalSettings) }}
      onMouseDown={() => focusPane(sessionId)}
      data-pane-id={sessionId}
      data-status={session.status}
    >
      {session.status === 'connecting' && (
        <div className="flex shrink-0 items-center gap-2 bg-amber-500/15 px-3 py-1 text-xs text-amber-600 dark:text-amber-200">
          <RotateCw className="size-3.5 animate-spin" />
          {session.attempt > 0
            ? `Menyambung ulang ke ${session.title} (percobaan ${session.attempt})…`
            : `Menghubungkan ke ${session.title}…`}
        </div>
      )}
      {(session.status === 'error' || session.status === 'disconnected') && (
        <EndedBanner
          status={session.status}
          message={session.message}
          attempt={session.attempt}
          nextRetryAt={session.nextRetryAt}
          onReconnect={() => void reconnectSession(sessionId)}
          onCancel={() => cancelReconnect(sessionId)}
          onClose={() => closePane(sessionId)}
        />
      )}
      {searchOpen && <SearchBar sessionId={sessionId} onClose={() => setSearch(null)} />}
      <div
        ref={containerRef}
        data-session-id={sessionId}
        className="min-h-0 flex-1 overflow-hidden p-1.5"
      />
    </div>
  )
}

function EndedBanner({
  status,
  message,
  attempt,
  nextRetryAt,
  onReconnect,
  onCancel,
  onClose
}: {
  status: 'error' | 'disconnected'
  message?: string
  attempt: number
  nextRetryAt?: number
  onReconnect: () => void
  onCancel: () => void
  onClose: () => void
}): React.JSX.Element {
  const seconds = useCountdown(nextRetryAt)
  const retrying = nextRetryAt !== undefined

  return (
    <div
      role="status"
      data-testid="ended-banner"
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-xs',
        status === 'error'
          ? 'bg-red-500/15 text-red-700 dark:text-red-200'
          : 'bg-neutral-500/20 text-neutral-700 dark:text-neutral-200'
      )}
    >
      <span className="font-medium">{status === 'error' ? 'Gagal' : 'Disconnected'}</span>
      <span className="opacity-80">{message}</span>
      {retrying && (
        <span data-testid="retry-countdown" className="opacity-80">
          · menyambung ulang dalam {seconds}s (percobaan {attempt})
        </span>
      )}
      <div className="ml-auto flex gap-1">
        <Button size="sm" variant="secondary" className="h-6 text-xs" onClick={onReconnect}>
          <RotateCw />
          {retrying ? 'Sekarang' : 'Reconnect'}
        </Button>
        {retrying && (
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onCancel}>
            Batal
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onClose}>
          <X />
          Tutup
        </Button>
      </div>
    </div>
  )
}

function useCountdown(target?: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (target === undefined) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [target])
  return target === undefined ? 0 : Math.max(0, Math.ceil((target - now) / 1000))
}
