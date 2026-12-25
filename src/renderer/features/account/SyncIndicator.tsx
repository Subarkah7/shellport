import { Cloud, CloudOff, RefreshCw, TriangleAlert } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { useAccountStore } from '@renderer/stores/account'
import { SYNC_LABEL } from './syncLabels'

/** Status sync di sidebar; klik = sync sekarang. Tidak tampil bila belum tertaut akun. */
export function SyncIndicator(): React.JSX.Element | null {
  const summary = useAccountStore((s) => s.summary)
  if (!summary?.linked) return null
  const { state, pending } = summary.status
  const Icon =
    state === 'syncing'
      ? RefreshCw
      : state === 'offline'
        ? CloudOff
        : state === 'idle'
          ? Cloud
          : TriangleAlert
  const warn = !['idle', 'syncing'].includes(state)
  return (
    <button
      data-testid="sync-indicator"
      data-state={state}
      title={summary.status.message ?? 'Klik untuk sync sekarang'}
      onClick={() => void window.api.account.syncNow()}
      className={cn(
        'mb-1 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent',
        warn && 'text-amber-600 dark:text-amber-400'
      )}
    >
      <Icon className={cn('size-4 shrink-0', state === 'syncing' && 'animate-spin')} />
      <span className="min-w-0 flex-1 truncate">{SYNC_LABEL[state]}</span>
      {pending > 0 && <span className="rounded bg-muted px-1.5 font-mono">{pending}</span>}
    </button>
  )
}
