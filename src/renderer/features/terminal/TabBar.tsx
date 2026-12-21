import { useEffect, useRef } from 'react'
import { Columns2, FolderSync, Home, SquareCode, X } from 'lucide-react'
import type { SessionStatusKind } from '@shared/session'
import { leaves } from '@renderer/lib/panes'
import { cn } from '@renderer/lib/utils'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useSftpStore } from '@renderer/stores/sftp'
import { useSnippetsStore } from '@renderer/stores/snippets'
import { closeWorkspaceTab } from '@renderer/features/sftp/actions'

const STATUS_DOT: Record<SessionStatusKind, string> = {
  connecting: 'bg-amber-400 animate-pulse',
  connected: 'bg-emerald-500',
  disconnected: 'bg-neutral-500',
  error: 'bg-red-500'
}

export function TabBar({ homeLabel }: { homeLabel: string }): React.JSX.Element {
  const { tabs, sessions, active, setActive } = useSessionsStore()
  const sftpConns = useSftpStore((s) => s.conns)
  const { panelOpen, togglePanel } = useSnippetsStore()
  const activeIsTerminal = tabs.some((t) => t.id === active && t.kind === 'terminal')
  const barRef = useRef<HTMLDivElement>(null)

  // Pastikan tab aktif terlihat saat tab sudah banyak.
  useEffect(() => {
    barRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])

  return (
    <div
      ref={barRef}
      role="tablist"
      className="flex h-10 shrink-0 items-stretch overflow-x-auto border-b"
    >
      <button
        role="tab"
        aria-selected={active === 'home'}
        onClick={() => setActive('home')}
        className={cn(
          'flex shrink-0 items-center gap-2 border-r px-4 text-sm text-muted-foreground hover:bg-accent',
          active === 'home' && 'bg-accent font-medium text-accent-foreground'
        )}
      >
        <Home className="size-4" />
        {homeLabel}
      </button>
      {tabs.map((t) => {
        let title: string
        let status: SessionStatusKind
        let color: string | null
        let detail: string | undefined
        let badge: React.ReactNode = null
        if (t.kind === 'terminal') {
          const s = sessions[t.focused]
          if (!s) return null
          title = s.title
          status = s.status
          color = s.color
          detail = s.message
          const paneCount = leaves(t.root).length
          if (paneCount > 1) {
            badge = (
              <span
                className="flex items-center gap-0.5 text-[10px] opacity-70"
                title={`${paneCount} pane`}
              >
                <Columns2 className="size-3" />
                {paneCount}
              </span>
            )
          }
        } else {
          const c = sftpConns[t.sftpId]
          title = t.title
          status = c?.status ?? 'disconnected'
          color = t.color
          detail = c?.message
          badge = <FolderSync className="size-3.5 opacity-70" aria-label="SFTP" />
        }
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={active === t.id}
            data-tab-id={t.id}
            data-tab-kind={t.kind}
            data-status={status}
            data-panes={t.kind === 'terminal' ? leaves(t.root).length : undefined}
            title={`${title}${t.kind === 'sftp' ? ' (SFTP)' : ''} — ${status}${detail ? `: ${detail}` : ''}`}
            onClick={() => setActive(t.id)}
            onAuxClick={(e) => e.button === 1 && closeWorkspaceTab(t.id)}
            className={cn(
              'group flex max-w-56 min-w-32 shrink-0 cursor-default items-center gap-2 border-r pr-1 pl-3 text-sm text-muted-foreground hover:bg-accent',
              active === t.id && 'bg-accent text-accent-foreground'
            )}
          >
            <span
              aria-label={status}
              className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])}
            />
            {color && (
              <span className="h-3 w-0.5 shrink-0 rounded" style={{ backgroundColor: color }} />
            )}
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {badge}
            <button
              aria-label={`Tutup ${title}`}
              onClick={(e) => {
                e.stopPropagation()
                closeWorkspaceTab(t.id)
              }}
              className="rounded p-0.5 opacity-60 hover:bg-background hover:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
      {activeIsTerminal && (
        <button
          aria-label="Panel snippet"
          aria-pressed={panelOpen}
          title="Panel snippet"
          onClick={togglePanel}
          className={cn(
            'sticky right-0 ml-auto flex shrink-0 items-center gap-1.5 border-l bg-background px-3 text-xs text-muted-foreground hover:bg-accent',
            panelOpen && 'text-foreground'
          )}
        >
          <SquareCode className="size-4" />
          Snippets
        </button>
      )}
    </div>
  )
}
