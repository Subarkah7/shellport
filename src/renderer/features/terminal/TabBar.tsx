import { useEffect, useRef } from 'react'
import { Columns2, Home, X } from 'lucide-react'
import type { SessionStatusKind } from '@shared/session'
import { leaves } from '@renderer/lib/panes'
import { cn } from '@renderer/lib/utils'
import { useSessionsStore } from '@renderer/stores/sessions'

const STATUS_DOT: Record<SessionStatusKind, string> = {
  connecting: 'bg-amber-400 animate-pulse',
  connected: 'bg-emerald-500',
  disconnected: 'bg-neutral-500',
  error: 'bg-red-500'
}

export function TabBar({ homeLabel }: { homeLabel: string }): React.JSX.Element {
  const { tabs, sessions, active, setActive, closeTab } = useSessionsStore()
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
        const s = sessions[t.focused]
        if (!s) return null
        const paneCount = leaves(t.root).length
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={active === t.id}
            data-tab-id={t.id}
            data-status={s.status}
            data-panes={paneCount}
            title={`${s.title} — ${s.status}${s.message ? `: ${s.message}` : ''}`}
            onClick={() => setActive(t.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
            className={cn(
              'group flex max-w-56 min-w-32 shrink-0 cursor-default items-center gap-2 border-r pr-1 pl-3 text-sm text-muted-foreground hover:bg-accent',
              active === t.id && 'bg-accent text-accent-foreground'
            )}
          >
            <span
              aria-label={s.status}
              className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[s.status])}
            />
            {s.color && (
              <span className="h-3 w-0.5 shrink-0 rounded" style={{ backgroundColor: s.color }} />
            )}
            <span className="min-w-0 flex-1 truncate">{s.title}</span>
            {paneCount > 1 && (
              <span
                className="flex items-center gap-0.5 text-[10px] opacity-70"
                title={`${paneCount} pane`}
              >
                <Columns2 className="size-3" />
                {paneCount}
              </span>
            )}
            <button
              aria-label={`Tutup ${s.title}`}
              onClick={(e) => {
                e.stopPropagation()
                closeTab(t.id)
              }}
              className="rounded p-0.5 opacity-60 hover:bg-background hover:opacity-100"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
