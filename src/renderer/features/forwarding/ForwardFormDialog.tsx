import { useState, type FormEvent } from 'react'
import { isLoopback, type ForwardSummary, type ForwardType } from '@shared/forwards'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { cn } from '@renderer/lib/utils'
import { useHostsStore } from '@renderer/stores/hosts'

const TYPES: { value: ForwardType; title: string; hint: string }[] = [
  { value: 'local', title: 'Local (-L)', hint: 'Port di komputer ini → tujuan lewat server' },
  { value: 'remote', title: 'Remote (-R)', hint: 'Port di server → tujuan dari komputer ini' },
  { value: 'dynamic', title: 'Dynamic (-D)', hint: 'Proxy SOCKS5 lewat server' }
]

export function ForwardFormDialog({
  open,
  forward,
  onOpenChange,
  onSaved
}: {
  open: boolean
  forward: ForwardSummary | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{forward ? 'Edit port forwarding' : 'Port forwarding baru'}</DialogTitle>
          <DialogDescription>
            Tunnel memakai koneksi SSH sendiri ke host yang dipilih.
          </DialogDescription>
        </DialogHeader>
        <ForwardForm forward={forward} onClose={() => onOpenChange(false)} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  )
}

function ForwardForm({
  forward,
  onClose,
  onSaved
}: {
  forward: ForwardSummary | null
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const hosts = useHostsStore((s) => s.hosts)
  const [type, setType] = useState<ForwardType>(forward?.type ?? 'local')
  const [label, setLabel] = useState(forward?.label ?? '')
  const [hostId, setHostId] = useState(forward?.hostId ?? hosts[0]?.id ?? '')
  const [bindAddress, setBindAddress] = useState(forward?.bindAddress ?? '127.0.0.1')
  const [bindPort, setBindPort] = useState(forward ? String(forward.bindPort) : '')
  const [destHost, setDestHost] = useState(forward?.destHost ?? '')
  const [destPort, setDestPort] = useState(forward?.destPort ? String(forward.destPort) : '')
  const [error, setError] = useState<string | null>(null)
  const [confirmExposure, setConfirmExposure] = useState(false)

  const exposed = !isLoopback(bindAddress.trim() || '127.0.0.1')
  // Konfirmasi berlaku untuk alamat yang sedang diisi; ganti alamat = konfirmasi ulang.
  const changeBind = (value: string): void => {
    setBindAddress(value)
    setConfirmExposure(false)
  }

  async function save(): Promise<void> {
    const res = await window.api.forwards.upsert({
      id: forward?.id,
      hostId,
      label,
      type,
      bindAddress: bindAddress.trim() || '127.0.0.1',
      bindPort: Number(bindPort),
      destHost: type === 'dynamic' ? null : destHost.trim() || null,
      destPort: type === 'dynamic' ? null : destPort ? Number(destPort) : null
    })
    if (!res.ok) {
      setConfirmExposure(false)
      return setError(res.error)
    }
    onSaved()
    onClose()
  }

  function submit(e: FormEvent): void {
    e.preventDefault()
    setError(null)
    const p = Number(bindPort)
    if (!Number.isInteger(p) || p < 1 || p > 65535)
      return setError('Port bind harus angka 1–65535.')
    // Bind selain loopback membuka port ke jaringan: wajib konfirmasi.
    if (exposed && !confirmExposure) return setConfirmExposure(true)
    void save()
  }

  const numeric = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(e.target.value.replace(/\D/g, '').slice(0, 5))

  return (
    <form onSubmit={submit} className="grid grid-cols-6 gap-3">
      <div
        role="radiogroup"
        aria-label="Jenis tunnel"
        className="col-span-6 grid grid-cols-3 gap-2"
      >
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={type === t.value}
            data-forward-type={t.value}
            onClick={() => setType(t.value)}
            className={cn(
              'flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left hover:bg-accent',
              type === t.value && 'border-ring ring-2 ring-ring/40'
            )}
          >
            <span className="text-sm font-medium">{t.title}</span>
            <span className="text-[11px] leading-tight text-muted-foreground">{t.hint}</span>
          </button>
        ))}
      </div>

      <div className="col-span-3 flex flex-col gap-2">
        <Label htmlFor="fw-label">Label</Label>
        <Input
          id="fw-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Postgres prod"
        />
      </div>
      <div className="col-span-3 flex flex-col gap-2">
        <Label htmlFor="fw-host">Lewat host</Label>
        <Select value={hostId} onValueChange={setHostId}>
          <SelectTrigger id="fw-host" className="w-full">
            <SelectValue placeholder="Pilih host" />
          </SelectTrigger>
          <SelectContent>
            {hosts.map((h) => (
              <SelectItem key={h.id} value={h.id}>
                {h.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="col-span-4 flex flex-col gap-2">
        <Label htmlFor="fw-bind">
          {type === 'remote' ? 'Alamat bind di server' : 'Alamat bind lokal'}
        </Label>
        <Input
          id="fw-bind"
          value={bindAddress}
          onChange={(e) => setBindAddress(e.target.value)}
          className="font-mono"
        />
      </div>
      <div className="col-span-2 flex flex-col gap-2">
        <Label htmlFor="fw-bind-port">Port</Label>
        <Input
          id="fw-bind-port"
          inputMode="numeric"
          value={bindPort}
          onChange={numeric(setBindPort)}
          placeholder="8080"
        />
      </div>
      <label className="col-span-6 flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={bindAddress.trim() === '0.0.0.0'}
          onChange={(e) => changeBind(e.target.checked ? '0.0.0.0' : '127.0.0.1')}
        />
        Izinkan perangkat lain di jaringan mengakses tunnel (bind 0.0.0.0)
      </label>

      {type !== 'dynamic' && (
        <>
          <div className="col-span-4 flex flex-col gap-2">
            <Label htmlFor="fw-dest">
              {type === 'local'
                ? 'Host tujuan (dilihat dari server)'
                : 'Host tujuan (dari komputer ini)'}
            </Label>
            <Input
              id="fw-dest"
              value={destHost}
              onChange={(e) => setDestHost(e.target.value)}
              className="font-mono"
              placeholder={type === 'local' ? 'db.internal' : '127.0.0.1'}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-2">
            <Label htmlFor="fw-dest-port">Port</Label>
            <Input
              id="fw-dest-port"
              inputMode="numeric"
              value={destPort}
              onChange={numeric(setDestPort)}
              placeholder="5432"
            />
          </div>
        </>
      )}

      {confirmExposure && exposed && (
        <div
          role="alert"
          data-testid="exposure-warning"
          className="col-span-6 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-xs"
        >
          <b>Tunnel akan terbuka ke jaringan.</b> Dengan bind ke <code>{bindAddress}</code>,
          perangkat lain yang bisa menjangkau {type === 'remote' ? 'server' : 'komputer ini'} dapat
          memakai tunnel ini tanpa password. Tekan
          <b> Simpan</b> sekali lagi untuk melanjutkan.
        </div>
      )}
      {error && (
        <p role="alert" className="col-span-6 text-sm text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="col-span-6">
        <Button type="button" variant="outline" onClick={onClose}>
          Batal
        </Button>
        <Button type="submit" variant={confirmExposure && exposed ? 'destructive' : 'default'}>
          {confirmExposure && exposed ? 'Ya, simpan' : 'Simpan'}
        </Button>
      </DialogFooter>
    </form>
  )
}
