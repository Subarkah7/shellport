import { useEffect, useState } from 'react'
import { Network, Pencil, Play, Plus, ShieldAlert, Square, Trash2 } from 'lucide-react'
import { describeForward, isLoopback, type ForwardSummary } from '@shared/forwards'
import { ConfirmDialog } from '@renderer/components/ConfirmDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useForwardsStore } from '@renderer/stores/forwards'
import { useHostsStore } from '@renderer/stores/hosts'
import { withPassword } from '@renderer/features/terminal/connect'
import { ForwardFormDialog } from './ForwardFormDialog'

const TYPE_BADGE = { local: 'L', remote: 'R', dynamic: 'D' } as const
const STATE_DOT = {
  stopped: 'bg-neutral-400',
  starting: 'bg-amber-400 animate-pulse',
  active: 'bg-emerald-500',
  error: 'bg-red-500'
} as const

type Dialog =
  | { kind: 'none' }
  | { kind: 'form'; forward: ForwardSummary | null }
  | { kind: 'delete'; forward: ForwardSummary }

export function ForwardingView(): React.JSX.Element {
  const { forwards, loaded, load } = useForwardsStore()
  const loadHosts = useHostsStore((s) => s.load)
  const [dialog, setDialog] = useState<Dialog>({ kind: 'none' })
  const [startErrors, setStartErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    void load()
    void loadHosts()
  }, [load, loadHosts])

  function start(f: ForwardSummary): void {
    const host = useHostsStore.getState().hosts.find((h) => h.id === f.hostId)
    if (!host) return
    setStartErrors((e) => ({ ...e, [f.id]: '' }))
    withPassword(host, (password) => {
      void window.api.forwards.start(f.id, password).then((res) => {
        if (!res.ok) setStartErrors((e) => ({ ...e, [f.id]: res.error }))
      })
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <p className="text-sm text-muted-foreground">
          {forwards.filter((f) => f.status.state === 'active').length} aktif dari {forwards.length}{' '}
          tunnel
        </p>
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => setDialog({ kind: 'form', forward: null })}
        >
          <Plus />
          Tunnel baru
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {loaded && forwards.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <Network className="size-8" />
            <p>Belum ada port forwarding.</p>
            <Button size="sm" onClick={() => setDialog({ kind: 'form', forward: null })}>
              <Plus />
              Tunnel baru
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2" data-testid="forward-list">
            {forwards.map((f) => {
              const running = f.status.state === 'active' || f.status.state === 'starting'
              const errorText = f.status.state === 'error' ? f.status.message : startErrors[f.id]
              return (
                <div
                  key={f.id}
                  data-forward-id={f.id}
                  data-forward-state={f.status.state}
                  className="flex items-center gap-3 rounded-lg border bg-sidebar p-3"
                >
                  <span
                    className={cn('size-2.5 shrink-0 rounded-full', STATE_DOT[f.status.state])}
                    aria-label={f.status.state}
                  />
                  <Badge variant="secondary" className="font-mono">
                    {TYPE_BADGE[f.type]}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{f.label}</span>
                      {!isLoopback(f.bindAddress) && (
                        <span
                          className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                          title="Terbuka ke jaringan"
                        >
                          <ShieldAlert className="size-3" />
                          terbuka ke jaringan
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {describeForward(f)} · via {f.hostLabel}
                    </div>
                    {errorText && (
                      <div
                        role="alert"
                        className="text-xs text-red-600 dark:text-red-400"
                        data-testid="forward-error"
                      >
                        {errorText}
                      </div>
                    )}
                  </div>
                  {f.status.state === 'active' && (
                    <span
                      className="text-xs text-muted-foreground tabular-nums"
                      data-testid="forward-connections"
                    >
                      {f.status.connections} koneksi
                    </span>
                  )}
                  {running ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void window.api.forwards.stop(f.id)}
                      disabled={f.status.state === 'starting'}
                    >
                      <Square />
                      Stop
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => start(f)}>
                      <Play />
                      Start
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Edit ${f.label}`}
                    disabled={running}
                    onClick={() => setDialog({ kind: 'form', forward: f })}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Hapus ${f.label}`}
                    onClick={() => setDialog({ kind: 'delete', forward: f })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <ForwardFormDialog
        open={dialog.kind === 'form'}
        forward={dialog.kind === 'form' ? dialog.forward : null}
        onOpenChange={(o) => !o && setDialog({ kind: 'none' })}
        onSaved={() => void load()}
      />
      <ConfirmDialog
        open={dialog.kind === 'delete'}
        title="Hapus tunnel?"
        description={
          dialog.kind === 'delete' ? (
            <>
              Preset <b>{dialog.forward.label}</b> dihapus (dan dihentikan bila aktif).
            </>
          ) : null
        }
        onConfirm={async () => {
          if (dialog.kind !== 'delete') return
          await window.api.forwards.delete(dialog.forward.id)
          await load()
        }}
        onOpenChange={(o) => !o && setDialog({ kind: 'none' })}
      />
    </div>
  )
}
