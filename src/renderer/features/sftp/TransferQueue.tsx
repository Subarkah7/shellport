import { useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronUp, X } from 'lucide-react'
import type { TransferInfo } from '@shared/sftp'
import { Button } from '@renderer/components/ui/button'
import { formatBytes, formatEta, formatSpeed } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import { useSftpStore } from '@renderer/stores/sftp'
import { cancelTransfer, clearFinished } from './actions'

const STATUS_LABEL: Record<TransferInfo['status'], string> = {
  queued: 'Antre',
  running: '',
  done: 'Selesai',
  error: 'Gagal',
  canceled: 'Dibatalkan'
}

export function TransferQueue({ sftpId }: { sftpId: string }): React.JSX.Element | null {
  const conn = useSftpStore((s) => s.conns[sftpId])
  const [collapsed, setCollapsed] = useState(false)
  if (!conn) return null
  const items = conn.order.map((id) => conn.transfers[id]!).filter(Boolean)
  const running = items.filter((t) => t.status === 'running').length
  const queued = items.filter((t) => t.status === 'queued').length
  const finished = items.length - running - queued
  const totalSpeed = items.reduce((sum, t) => sum + (t.status === 'running' ? t.speed : 0), 0)

  return (
    <div className="flex shrink-0 flex-col border-t" data-testid="transfer-queue">
      <div className="flex items-center gap-3 px-3 py-1.5 text-xs">
        <button
          className="flex items-center gap-1 font-medium"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          Transfer
        </button>
        <span className="text-muted-foreground" data-testid="transfer-summary">
          {items.length === 0
            ? 'Belum ada transfer — seret file antar panel'
            : `${running} berjalan · ${queued} antre · ${finished} selesai`}
          {totalSpeed > 0 && ` · ${formatSpeed(totalSpeed)}`}
        </span>
        {finished > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-6 text-xs"
            onClick={() => clearFinished(sftpId)}
          >
            Bersihkan yang selesai
          </Button>
        )}
      </div>
      {!collapsed && items.length > 0 && (
        <div className="max-h-44 overflow-auto border-t">
          {[...items].reverse().map((t) => (
            <TransferRow key={t.id} t={t} />
          ))}
        </div>
      )}
    </div>
  )
}

function TransferRow({ t }: { t: TransferInfo }): React.JSX.Element {
  const pct =
    t.size > 0 ? Math.min(100, (t.transferred / t.size) * 100) : t.status === 'done' ? 100 : 0
  const active = t.status === 'running' || t.status === 'queued'
  return (
    <div
      className="grid grid-cols-[16px_minmax(0,1fr)_minmax(120px,240px)_150px_24px] items-center gap-3 px-3 py-1 text-xs"
      data-transfer-id={t.id}
      data-transfer-status={t.status}
    >
      {t.direction === 'upload' ? (
        <ArrowUpFromLine className="size-3.5 text-sky-500" aria-label="upload" />
      ) : (
        <ArrowDownToLine className="size-3.5 text-emerald-500" aria-label="download" />
      )}
      <span className="truncate" title={t.direction === 'upload' ? t.remotePath : t.localPath}>
        {t.name}
      </span>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            t.status === 'error'
              ? 'bg-red-500'
              : t.status === 'canceled'
                ? 'bg-neutral-400'
                : t.status === 'done'
                  ? 'bg-emerald-500'
                  : 'bg-sky-500'
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span
        className={cn(
          'truncate tabular-nums text-muted-foreground',
          t.status === 'error' && 'text-red-500'
        )}
        title={t.error}
      >
        {t.status === 'running'
          ? `${formatBytes(t.transferred)} / ${formatBytes(t.size)} · ${formatSpeed(t.speed)} ${formatEta(t.size - t.transferred, t.speed)}`
          : t.status === 'error'
            ? `Gagal: ${t.error ?? ''}`
            : `${STATUS_LABEL[t.status]} · ${formatBytes(t.size)}`}
      </span>
      {active ? (
        <button
          aria-label={`Batalkan ${t.name}`}
          className="rounded p-0.5 hover:bg-accent"
          onClick={() => cancelTransfer(t.id)}
        >
          <X className="size-3.5" />
        </button>
      ) : (
        <span />
      )}
    </div>
  )
}
