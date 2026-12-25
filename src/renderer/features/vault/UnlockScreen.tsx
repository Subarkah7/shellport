import { useState, type FormEvent } from 'react'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useVaultStore } from '@renderer/stores/vault'
import { RecoverScreen } from './RecoverScreen'
import { AccountRecoverForm } from '@renderer/features/account/AccountRecoverForm'
import { VaultCard } from './VaultCard'

export function UnlockScreen(): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const hasRecoveryKey = useVaultStore((s) => s.info?.hasRecoveryKey ?? false)
  const accountMode = useVaultStore((s) => s.info?.mode === 'account')

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (!password) return
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.vault.unlock({ password })
      if (!result.ok) {
        setError('Master password salah.')
        setPassword('')
      }
    } catch {
      setError('Gagal membuka vault. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  if (recovering && accountMode) {
    return (
      <VaultCard
        title="Pulihkan akun"
        description="Masukkan recovery key akun dan buat password baru (butuh koneksi internet)."
      >
        <AccountRecoverForm onBack={() => setRecovering(false)} />
      </VaultCard>
    )
  }
  if (recovering) return <RecoverScreen onBack={() => setRecovering(false)} />

  return (
    <VaultCard
      title="Vault terkunci"
      description={
        accountMode
          ? 'Masukkan password akun Shellport untuk membuka vault.'
          : 'Masukkan master password untuk membuka Shellport.'
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Master password</Label>
          <Input
            id="password"
            type="password"
            autoFocus
            autoComplete="current-password"
            aria-invalid={error ? true : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !password}>
          {busy ? 'Membuka…' : 'Buka vault'}
        </Button>
        {hasRecoveryKey && (
          <button
            type="button"
            className="text-xs text-muted-foreground underline"
            onClick={() => setRecovering(true)}
          >
            {accountMode
              ? 'Lupa password akun? Pakai recovery key'
              : 'Lupa master password? Pakai recovery key'}
          </button>
        )}
      </form>
    </VaultCard>
  )
}
