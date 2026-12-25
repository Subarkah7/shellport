import { useState, type FormEvent } from 'react'
import { MonitorX } from 'lucide-react'
import type { DeviceSummary } from '@shared/account'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useAccountStore } from '@renderer/stores/account'
import { useVaultStore } from '@renderer/stores/vault'

/**
 * Form masuk akun. Dipakai di layar setup (perangkat baru), Settings (menautkan vault lokal),
 * dan saat sesi berakhir (masuk lagi). Menangani batas perangkat & email belum diverifikasi.
 */
export function AccountLoginForm({
  defaultServerUrl,
  fixedEmail,
  submitLabel = 'Masuk',
  onDone,
  onForgot
}: {
  defaultServerUrl: string
  fixedEmail?: string
  submitLabel?: string
  onDone?: () => void
  onForgot?: (serverUrl: string, email: string) => void
}): React.JSX.Element {
  const [serverUrl, setServerUrl] = useState(defaultServerUrl)
  const [email, setEmail] = useState(fixedEmail ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [limit, setLimit] = useState<{ message: string; devices: DeviceSummary[] } | null>(null)

  async function submit(replaceDeviceId?: string): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.account.login({ serverUrl, email, password, replaceDeviceId })
      if (!res.ok) return setError(res.error)
      if (res.value.kind === 'unverified') return setError(res.value.message)
      if (res.value.kind === 'device_limit') return setLimit(res.value)
      setPassword('')
      setLimit(null)
      await Promise.all([useAccountStore.getState().load(), useVaultStore.getState().refreshInfo()])
      onDone?.()
    } catch {
      setError('Gagal masuk. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(e: FormEvent): void {
    e.preventDefault()
    void submit()
  }

  if (limit) {
    return (
      <div className="flex flex-col gap-3" data-testid="device-limit">
        <p className="text-sm">
          {limit.message} Pilih perangkat yang tidak dipakai lagi untuk diganti:
        </p>
        <ul className="flex flex-col gap-2">
          {limit.devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{d.name}</span>{' '}
                <span className="text-muted-foreground">({d.platform})</span>
              </span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit(d.id)}>
                <MonitorX />
                Ganti
              </Button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button variant="ghost" size="sm" onClick={() => setLimit(null)}>
          Batal
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="acc-server">Server sync</Label>
        <Input
          id="acc-server"
          placeholder="https://sync.example.com"
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="acc-email">Email</Label>
        <Input
          id="acc-email"
          type="email"
          autoComplete="username"
          readOnly={!!fixedEmail}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="acc-password">Password akun</Label>
        <Input
          id="acc-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy || !serverUrl || !email || !password}>
        {busy ? 'Masuk…' : submitLabel}
      </Button>
      {onForgot && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={() => onForgot(serverUrl, email)}
        >
          Lupa password akun? Pakai recovery key
        </button>
      )}
    </form>
  )
}
