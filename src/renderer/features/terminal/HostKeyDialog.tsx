import { useEffect, useState } from 'react'
import { ShieldAlert, ShieldQuestion } from 'lucide-react'
import type { HostKeyPrompt } from '@shared/session'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'

/** Menampilkan permintaan verifikasi host key dari main satu per satu. Menutup = tolak. */
export function HostKeyDialog(): React.JSX.Element {
  const [queue, setQueue] = useState<HostKeyPrompt[]>([])
  const current = queue[0]

  useEffect(() => window.api.hostkey.onVerify((p) => setQueue((q) => [...q, p])), [])

  function answer(accept: boolean): void {
    if (!current) return
    void window.api.hostkey.respond(current.requestId, accept)
    setQueue((q) => q.slice(1))
  }

  const changed = current?.check === 'changed'
  const target = current ? `${current.hostname}:${current.port}` : ''

  return (
    <Dialog open={!!current} onOpenChange={(open) => !open && answer(false)}>
      <DialogContent className="sm:max-w-lg" data-hostkey-check={current?.check}>
        <DialogHeader>
          <DialogTitle
            className={
              changed ? 'flex items-center gap-2 text-destructive' : 'flex items-center gap-2'
            }
          >
            {changed ? <ShieldAlert className="size-5" /> : <ShieldQuestion className="size-5" />}
            {changed ? 'PERINGATAN: host key berubah!' : 'Host belum dikenal'}
          </DialogTitle>
          <DialogDescription>
            {changed ? (
              <>
                Host key untuk <b>{target}</b> berbeda dari yang tersimpan. Ini bisa berarti server
                di-install ulang — atau ada pihak yang menyadap koneksi (man-in-the-middle). Jangan
                lanjutkan kecuali kamu yakin perubahan ini sah.
              </>
            ) : (
              <>
                Ini pertama kalinya terhubung ke <b>{target}</b>. Pastikan fingerprint di bawah sama
                dengan milik server sebelum melanjutkan.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {current && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-md bg-muted p-3 text-xs">
            <dt className="text-muted-foreground">Tipe key</dt>
            <dd className="font-mono">{current.keyType}</dd>
            {changed && (
              <>
                <dt className="text-muted-foreground">Fingerprint lama</dt>
                <dd className="font-mono break-all line-through opacity-70">
                  {current.previousFingerprint}
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">
              {changed ? 'Fingerprint baru' : 'Fingerprint'}
            </dt>
            <dd data-testid="hostkey-fingerprint" className="font-mono break-all">
              {current.fingerprint}
            </dd>
          </dl>
        )}

        <DialogFooter>
          <Button variant={changed ? 'default' : 'outline'} onClick={() => answer(false)}>
            {changed ? 'Tolak (disarankan)' : 'Batal'}
          </Button>
          <Button variant={changed ? 'destructive' : 'default'} onClick={() => answer(true)}>
            {changed ? 'Terima key baru' : 'Percaya & lanjutkan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
