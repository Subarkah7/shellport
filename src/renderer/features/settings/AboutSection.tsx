import { useEffect } from 'react'
import { Download, RefreshCw, RotateCw } from 'lucide-react'
import type { UpdateState } from '@shared/update'
import { Button } from '@renderer/components/ui/button'
import { useUpdateStore } from '@renderer/stores/update'
import { Toggle } from './Toggle'

function statusText(s: UpdateState): string {
  switch (s.phase) {
    case 'idle':
      return 'Belum diperiksa.'
    case 'checking':
      return 'Memeriksa pembaruan…'
    case 'up-to-date':
      return 'Kamu memakai versi terbaru.'
    case 'available':
      return `Versi ${s.latestVersion ?? ''} tersedia.`
    case 'downloading':
      return `Mengunduh versi ${s.latestVersion ?? ''}… ${s.percent ?? 0}%`
    case 'downloaded':
      return `Versi ${s.latestVersion ?? ''} siap dipasang. Restart untuk memperbarui.`
    case 'error':
      return s.error ?? 'Gagal memeriksa pembaruan.'
  }
}

const MODE_NOTE: Record<UpdateState['mode'], string> = {
  auto: 'Pembaruan diunduh otomatis dan dipasang saat Shellport di-restart.',
  manual:
    'Di perangkat ini pembaruan tidak bisa dipasang otomatis; Shellport memberi tahu bila ada versi baru dan membuka halaman unduhan.',
  disabled: 'Pembaruan otomatis tidak aktif di build ini.'
}

export function AboutSection(): React.JSX.Element {
  const { state, check, setAutoCheck, install } = useUpdateStore()

  // Muat ulang saat halaman Settings dibuka (store juga diperbarui lewat event).
  useEffect(() => void useUpdateStore.getState().load(), [])

  if (!state) return <p className="text-sm text-muted-foreground">…</p>
  const busy = state.phase === 'checking' || state.phase === 'downloading'

  return (
    <div className="flex flex-col gap-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
        <dt className="text-muted-foreground">Versi</dt>
        <dd data-testid="app-version">{state.currentVersion}</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd data-testid="update-status" role="status">
          {statusText(state)}
        </dd>
        <dt className="text-muted-foreground">Terakhir diperiksa</dt>
        <dd>{state.lastCheckedAt ? new Date(state.lastCheckedAt).toLocaleString() : '—'}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">{MODE_NOTE[state.mode]}</p>
      {state.mode !== 'disabled' && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}>
              <RefreshCw className={busy ? 'animate-spin' : undefined} />
              Cek pembaruan
            </Button>
            {state.mode === 'auto' && state.phase === 'downloaded' && (
              <Button size="sm" onClick={() => void install(false)}>
                <RotateCw />
                Restart untuk memperbarui
              </Button>
            )}
            {state.mode === 'manual' && state.phase === 'available' && (
              <Button size="sm" onClick={() => void window.api.update.openRelease()}>
                <Download />
                Buka halaman unduhan
              </Button>
            )}
          </div>
          <Toggle
            id="update-auto-check"
            label="Periksa pembaruan otomatis (saat dibuka dan tiap 6 jam)"
            checked={state.autoCheck}
            onChange={(v) => void setAutoCheck(v)}
          />
        </>
      )}
    </div>
  )
}
