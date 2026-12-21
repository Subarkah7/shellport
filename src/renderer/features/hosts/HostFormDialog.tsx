import { useMemo, useState, type FormEvent } from 'react'
import { HOST_COLORS, parseTags, type AuthType, type HostSummary } from '@shared/hosts'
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

const NONE = '__none__'

interface FormState {
  label: string
  hostname: string
  port: string
  username: string
  authType: AuthType
  password: string
  keyId: string
  jumpHostId: string
  groupId: string
  tags: string
  color: string | null
}

function initialState(host: HostSummary | null, defaultGroupId: string | null): FormState {
  return {
    label: host?.label ?? '',
    hostname: host?.hostname ?? '',
    port: String(host?.port ?? 22),
    username: host?.username ?? '',
    authType: host?.authType ?? 'password',
    password: '',
    keyId: host?.keyId ?? NONE,
    jumpHostId: host?.jumpHostId ?? NONE,
    groupId: host ? (host.groupId ?? NONE) : (defaultGroupId ?? NONE),
    tags: host?.tags.join(', ') ?? '',
    color: host?.color ?? null
  }
}

export function HostFormDialog({
  open,
  host,
  defaultGroupId,
  onOpenChange,
  onSaved
}: {
  open: boolean
  /** null = host baru */
  host: HostSummary | null
  defaultGroupId: string | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Konten di-mount ulang setiap dialog dibuka, jadi state form selalu segar. */}
        <HostForm
          host={host}
          defaultGroupId={defaultGroupId}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      </DialogContent>
    </Dialog>
  )
}

function HostForm({
  host,
  defaultGroupId,
  onClose,
  onSaved
}: {
  host: HostSummary | null
  defaultGroupId: string | null
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const { hosts, groups, keys } = useHostsStore()
  const [form, setForm] = useState<FormState>(() => initialState(host, defaultGroupId))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Kandidat jump host: bukan host ini, dan bukan host yang sendiri memakai jump host (maks. 1 level).
  const jumpCandidates = useMemo(
    () => hosts.filter((h) => h.id !== host?.id && !h.jumpHostId),
    [hosts, host]
  )

  const set = <K extends keyof FormState>(key: K, value: FormState[K]): void =>
    setForm((f) => ({ ...f, [key]: value }))

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    const port = Number(form.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError('Port harus angka 1–65535.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await window.api.hosts.upsert({
      id: host?.id,
      label: form.label,
      hostname: form.hostname,
      port,
      username: form.username,
      authType: form.authType,
      // Kosong saat edit = password lama dipertahankan.
      password: form.authType === 'password' && form.password !== '' ? form.password : undefined,
      keyId: form.keyId === NONE ? null : form.keyId,
      jumpHostId: form.jumpHostId === NONE ? null : form.jumpHostId,
      groupId: form.groupId === NONE ? null : form.groupId,
      tags: parseTags(form.tags),
      color: form.color
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved()
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{host ? 'Edit host' : 'Host baru'}</DialogTitle>
        <DialogDescription>Password disimpan terenkripsi di vault.</DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="grid grid-cols-6 gap-3">
        <Field label="Label" id="label" className="col-span-6">
          <Input
            id="label"
            autoFocus
            value={form.label}
            onChange={(e) => set('label', e.target.value)}
            placeholder="web-prod-1"
          />
        </Field>
        <Field label="Hostname / IP" id="hostname" className="col-span-4">
          <Input
            id="hostname"
            value={form.hostname}
            onChange={(e) => set('hostname', e.target.value)}
            placeholder="10.0.0.5"
          />
        </Field>
        <Field label="Port" id="port" className="col-span-2">
          <Input
            id="port"
            inputMode="numeric"
            value={form.port}
            onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Field label="Username" id="username" className="col-span-3">
          <Input
            id="username"
            value={form.username}
            onChange={(e) => set('username', e.target.value)}
            placeholder="root"
          />
        </Field>
        <Field label="Autentikasi" id="authType" className="col-span-3">
          <Select value={form.authType} onValueChange={(v) => set('authType', v as AuthType)}>
            <SelectTrigger id="authType" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="password">Password</SelectItem>
              <SelectItem value="key">SSH key</SelectItem>
              <SelectItem value="agent">SSH agent</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        {form.authType === 'password' && (
          <Field label="Password" id="password" className="col-span-6">
            <Input
              id="password"
              type="password"
              autoComplete="off"
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              placeholder={
                host?.hasPassword
                  ? '•••••••• (kosongkan untuk tetap)'
                  : 'Opsional — bisa diisi saat connect'
              }
            />
          </Field>
        )}
        {form.authType === 'key' && (
          <Field label="SSH key" id="keyId" className="col-span-6">
            <Select value={form.keyId} onValueChange={(v) => set('keyId', v)}>
              <SelectTrigger id="keyId" className="w-full">
                <SelectValue placeholder="Pilih key" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE} disabled>
                  {keys.length ? 'Pilih key' : 'Belum ada key — tambahkan di Keychain'}
                </SelectItem>
                {keys.map((k) => (
                  <SelectItem key={k.id} value={k.id}>
                    {k.label} ({k.type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        <Field label="Grup" id="groupId" className="col-span-3">
          <Select value={form.groupId} onValueChange={(v) => set('groupId', v)}>
            <SelectTrigger id="groupId" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Ungrouped</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Jump host" id="jumpHostId" className="col-span-3">
          <Select value={form.jumpHostId} onValueChange={(v) => set('jumpHostId', v)}>
            <SelectTrigger id="jumpHostId" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Tidak ada</SelectItem>
              {jumpCandidates.map((h) => (
                <SelectItem key={h.id} value={h.id}>
                  {h.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field label="Tag (pisahkan dengan koma)" id="tags" className="col-span-6">
          <Input
            id="tags"
            value={form.tags}
            onChange={(e) => set('tags', e.target.value)}
            placeholder="prod, web"
          />
        </Field>

        <div className="col-span-6 flex flex-col gap-2">
          <Label>Warna</Label>
          <div className="flex gap-2">
            <ColorSwatch selected={form.color === null} onClick={() => set('color', null)} />
            {HOST_COLORS.map((c) => (
              <ColorSwatch
                key={c}
                color={c}
                selected={form.color === c}
                onClick={() => set('color', c)}
              />
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="col-span-6 text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter className="col-span-6 mt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Menyimpan…' : 'Simpan'}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

function Field({
  label,
  id,
  className,
  children
}: {
  label: string
  id: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function ColorSwatch({
  color,
  selected,
  onClick
}: {
  color?: string
  selected: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={color ?? 'Tanpa warna'}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'size-6 rounded-full border-2 transition',
        selected ? 'border-foreground' : 'border-transparent',
        !color &&
          'bg-muted bg-[linear-gradient(45deg,transparent_45%,var(--muted-foreground)_45%,var(--muted-foreground)_55%,transparent_55%)]'
      )}
      style={color ? { backgroundColor: color } : undefined}
    />
  )
}
