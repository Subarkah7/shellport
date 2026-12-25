import { useState, type FormEvent } from 'react'
import { MASTER_PASSWORD_MIN } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { VaultCard } from './VaultCard'

/** Buka vault dengan recovery key dan buat master password baru. */
export function RecoverScreen({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [recoveryKey, setRecoveryKey] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (password.length < MASTER_PASSWORD_MIN) {
      setError(`Master password baru minimal ${MASTER_PASSWORD_MIN} karakter.`)
      return
    }
    if (password !== confirm) {
      setError('Konfirmasi password tidak sama.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // Berhasil → status menjadi 'unlocked' lewat event vault:changed.
      const res = await window.api.vault.recover({ recoveryKey, newPassword: password })
      if (!res.ok) setError(res.error)
    } catch {
      setError('Gagal membuka vault. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <VaultCard
      title="Pulihkan dengan recovery key"
      description="Masukkan recovery key, lalu buat master password baru."
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="recovery-key">Recovery key</Label>
          <Input
            id="recovery-key"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            className="font-mono text-xs uppercase"
            value={recoveryKey}
            onChange={(e) => setRecoveryKey(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-password">Master password baru</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-password-confirm">Ulangi master password baru</Label>
          <Input
            id="new-password-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !recoveryKey.trim()}>
          {busy ? 'Memulihkan…' : 'Pulihkan vault'}
        </Button>
        <button type="button" className="text-xs text-muted-foreground underline" onClick={onBack}>
          Kembali ke master password
        </button>
      </form>
    </VaultCard>
  )
}
