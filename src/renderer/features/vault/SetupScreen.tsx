import { useEffect, useState, type FormEvent } from 'react'
import { MASTER_PASSWORD_MIN } from '@shared/vault'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { useVaultStore } from '@renderer/stores/vault'
import { VaultCard } from './VaultCard'
import { useAccountStore } from '@renderer/stores/account'
import { AccountLoginForm } from '@renderer/features/account/AccountLoginForm'
import { AccountRecoverForm } from '@renderer/features/account/AccountRecoverForm'

export function SetupScreen(): React.JSX.Element {
  const [mode, setMode] = useState<'local' | 'account' | 'forgot'>('local')
  const [forgot, setForgot] = useState({ serverUrl: '', email: '' })
  const summary = useAccountStore((s) => s.summary)
  useEffect(() => void useAccountStore.getState().load(), [])

  if (mode === 'account') {
    return (
      <VaultCard
        title="Masuk ke akun Shellport"
        description="Data dari akun disinkronkan ke perangkat ini. Master password = password akun."
      >
        <div className="flex flex-col gap-3">
          <AccountLoginForm
            defaultServerUrl={summary?.serverUrl ?? ''}
            onForgot={(serverUrl, email) => {
              setForgot({ serverUrl, email })
              setMode('forgot')
            }}
          />
          <button
            type="button"
            className="text-xs text-muted-foreground underline"
            onClick={() => setMode('local')}
          >
            Kembali: buat vault lokal
          </button>
        </div>
      </VaultCard>
    )
  }
  if (mode === 'forgot') {
    return (
      <VaultCard
        title="Pulihkan akun"
        description="Masukkan recovery key akun dan buat password baru."
      >
        <AccountRecoverForm
          serverUrl={forgot.serverUrl}
          email={forgot.email}
          askEmail
          onBack={() => setMode('account')}
        />
      </VaultCard>
    )
  }
  return <LocalSetup onAccount={() => setMode('account')} />
}

function LocalSetup({ onAccount }: { onAccount: () => void }): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (password.length < MASTER_PASSWORD_MIN) {
      setError(`Master password minimal ${MASTER_PASSWORD_MIN} karakter.`)
      return
    }
    if (password !== confirm) {
      setError('Konfirmasi password tidak sama.')
      return
    }
    setError(null)
    setBusy(true)
    // Setelah vault dibuat, VaultGate menampilkan langkah recovery key dulu.
    useVaultStore.getState().setOnboardingRecovery(true)
    try {
      // Status berubah ke 'unlocked' lewat event vault:changed.
      await window.api.vault.setup({ password })
    } catch {
      useVaultStore.getState().setOnboardingRecovery(false)
      setError('Gagal membuat vault. Coba lagi.')
      setBusy(false)
    }
  }

  return (
    <VaultCard
      title="Buat master password"
      description="Master password mengenkripsi semua password dan SSH key yang kamu simpan di Shellport."
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Master password</Label>
          <Input
            id="password"
            type="password"
            autoFocus
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="confirm">Ulangi master password</Label>
          <Input
            id="confirm"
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
        <p className="rounded-md bg-accent px-3 py-2 text-xs text-muted-foreground">
          Langkah berikutnya: simpan <b>recovery key</b>. Tanpa master password maupun recovery key,
          data di vault <b>tidak bisa dipulihkan</b>.
        </p>
        <Button type="submit" disabled={busy}>
          {busy ? 'Membuat vault…' : 'Buat vault'}
        </Button>
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={onAccount}
        >
          Sudah punya akun Shellport? Masuk
        </button>
      </form>
    </VaultCard>
  )
}
