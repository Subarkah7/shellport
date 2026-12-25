import { Download, RotateCw, X } from 'lucide-react'
import type { UpdateActivity } from '@shared/update'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useUpdateStore } from '@renderer/stores/update'

/** Banner di bawah workspace saat update siap dipasang (auto) atau tersedia (manual). */
export function UpdateBanner(): React.JSX.Element | null {
  const { state, dismissed, install, dismiss } = useUpdateStore()
  if (!state?.latestVersion || dismissed === state.latestVersion) return null
  const ready = state.mode === 'auto' && state.phase === 'downloaded'
  const manual = state.mode === 'manual' && state.phase === 'available'
  if (!ready && !manual) return null

  return (
    <div
      role="status"
      data-testid="update-banner"
      className="flex items-center gap-3 border-t bg-sky-500/10 px-4 py-1.5 text-xs"
    >
      <span>
        {ready
          ? `Shellport ${state.latestVersion} siap dipasang.`
          : `Shellport ${state.latestVersion} tersedia.`}
      </span>
      {ready ? (
        <Button size="sm" variant="outline" className="h-6" onClick={() => void install(false)}>
          <RotateCw />
          Restart untuk memperbarui
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-6"
          onClick={() => void window.api.update.openRelease()}
        >
          <Download />
          Unduh
        </Button>
      )}
      <button
        aria-label="Tutup pemberitahuan pembaruan"
        className="ml-auto opacity-60 hover:opacity-100"
        onClick={dismiss}
      >
        <X className="size-4" />
      </button>
    </div>
  )
}

function describeActivity(a: UpdateActivity): string[] {
  const out: string[] = []
  if (a.sessions) out.push(`${a.sessions} sesi terminal`)
  if (a.transfers) out.push(`${a.transfers} transfer SFTP`)
  if (a.tunnels) out.push(`${a.tunnels} tunnel`)
  return out
}

/** Konfirmasi restart bila masih ada sesi/transfer/tunnel. Di-mount sekali di workspace. */
export function UpdateRestartDialog(): React.JSX.Element {
  const { blockers, install, cancelInstall } = useUpdateStore()
  return (
    <Dialog open={!!blockers} onOpenChange={(open) => !open && cancelInstall()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Restart sekarang?</DialogTitle>
          <DialogDescription>
            Restart untuk memperbarui akan memutus aktivitas berikut. Kamu bisa menunggu sampai
            selesai — pembaruan juga terpasang otomatis saat Shellport ditutup.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc pl-5 text-sm" data-testid="update-blockers">
          {blockers && describeActivity(blockers).map((line) => <li key={line}>{line}</li>)}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={cancelInstall}>
            Nanti saja
          </Button>
          <Button variant="destructive" onClick={() => void install(true)}>
            Putuskan &amp; restart
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
