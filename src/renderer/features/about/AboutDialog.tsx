import { useEffect, useState } from 'react'
import { Check, Copy, RefreshCw } from 'lucide-react'
import type { AppInfo } from '@shared/ipc'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { useUiStore } from '@renderer/stores/ui'
import { useUpdateStore } from '@renderer/stores/update'
import { toastError } from '@renderer/lib/toast'
import { statusText } from '@renderer/features/settings/update-status'
import icon from '../../../../resources/icon.png'
import { aboutInfoText, platformLabel } from './info'

/** Dialog "Tentang Shellport" (menu aplikasi). Dipasang di luar VaultGate: bisa dibuka saat terkunci. */
export function AboutDialog(): React.JSX.Element {
  const { aboutOpen, setAboutOpen } = useUiStore()

  useEffect(
    () =>
      window.api.ui.onCommand((command) => {
        if (command === 'about') setAboutOpen(true)
      }),
    [setAboutOpen]
  )

  return (
    <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
      <DialogContent className="sm:max-w-sm" data-testid="about-dialog">
        <AboutBody />
      </DialogContent>
    </Dialog>
  )
}

function AboutBody(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [copied, setCopied] = useState(false)
  const { state: update, check } = useUpdateStore()

  useEffect(() => {
    void window.api.app.info().then(setInfo)
    void useUpdateStore.getState().load()
    // Saat vault terkunci, Workspace (yang berlangganan event update) tidak ter-mount.
    return useUpdateStore.getState().subscribe()
  }, [])

  async function copyInfo(): Promise<void> {
    if (!info) return
    try {
      await navigator.clipboard.writeText(aboutInfoText(info))
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch (e) {
      toastError(e)
    }
  }

  const busy = update?.phase === 'checking' || update?.phase === 'downloading'

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <img src={icon} alt="" className="size-20" draggable={false} />
      <div className="flex flex-col gap-1">
        <DialogTitle className="text-xl">Shellport</DialogTitle>
        <p className="text-sm" data-testid="about-version">
          Versi {info?.version ?? '…'}
        </p>
        <DialogDescription>
          SSH client desktop — hosts, terminal, SFTP, port forwarding, dan snippet.
        </DialogDescription>
      </div>

      {info && (
        <dl className="grid w-full grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border bg-muted/40 px-4 py-3 text-left text-xs select-text">
          <dt className="text-muted-foreground">Electron</dt>
          <dd className="font-mono">{info.versions.electron}</dd>
          <dt className="text-muted-foreground">Chrome</dt>
          <dd className="font-mono">{info.versions.chrome}</dd>
          <dt className="text-muted-foreground">Node</dt>
          <dd className="font-mono">{info.versions.node}</dd>
          <dt className="text-muted-foreground">Sistem</dt>
          <dd className="font-mono">
            {platformLabel(info.platform)} {info.osVersion} ({info.arch})
          </dd>
        </dl>
      )}

      {update && update.mode !== 'disabled' && (
        <p className="text-xs text-muted-foreground" role="status">
          {statusText(update)}
        </p>
      )}

      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="outline" size="sm" disabled={!info} onClick={() => void copyInfo()}>
          {copied ? <Check /> : <Copy />}
          {copied ? 'Tersalin' : 'Salin info'}
        </Button>
        {update && update.mode !== 'disabled' && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}>
            <RefreshCw className={busy ? 'animate-spin' : undefined} />
            Cek pembaruan
          </Button>
        )}
      </div>
    </div>
  )
}
